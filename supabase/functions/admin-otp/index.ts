// Supabase Edge Function: admin-otp
// Production server-side security for BIG X SPORTS 360 Admin Auth:
// - Server-side brute-force rate limiting (IP + action scoped)
// - One-time OTP challenge nonce replay protection
// - Constant-time HMAC-SHA256 verification for admin code, login OTP, and password reset OTP

import { createClient } from 'jsr:@supabase/supabase-js@2';
import { LOGO_BASE64 } from './logoData.ts';

const cachedLogoBase64: string = LOGO_BASE64;

function normalizeOrigin(val: string): string {
  return val.trim().replace(/\/+$/, '');
}

function isTrustedPlatformOrigin(origin: string): boolean {
  return (
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin) ||
    /^https:\/\/([a-z0-9-]+\.)?bigxsports360\.com$/i.test(origin) ||
    /^https:\/\/big-x-sports-360[a-z0-9-]*\.onrender\.com$/i.test(origin) ||
    /^https:\/\/[a-z0-9-]+\.hostingersite\.com$/i.test(origin)
  );
}

function resolveCorsOrigin(req: Request): string {
  const allowedRaw = (Deno.env.get('ALLOWED_ORIGINS') || '').trim();
  const origin = normalizeOrigin(req.headers.get('origin') || '');
  if (!allowedRaw) return origin || '*';
  const allowed = allowedRaw.split(',').map(normalizeOrigin).filter(Boolean);
  if (allowed.includes('*')) return origin || '*';
  if (origin && (allowed.includes(origin) || isTrustedPlatformOrigin(origin))) {
    return origin;
  }
  return allowed[0] || '*';
}

function makeCorsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveCorsOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

type OtpAction =
  | 'config'
  | 'verify-admin-code'
  | 'send-login-otp'
  | 'verify-login-otp'
  | 'send-reset-otp'
  | 'reset-password'
  | 'update-admin-pin';

interface OtpRequest {
  action: OtpAction;
  code?: string;
  codeToken?: string;
  email?: string;
  password?: string;
  otp?: string;
  challengeToken?: string;
  newPassword?: string;
  newPin?: string;
  useSandboxSender?: boolean;
}

interface CodeGatePayload {
  purpose: 'code-gate';
  exp: number;
}

interface ChallengePayload {
  nonce: string;
  email: string;
  purpose: 'login' | 'reset';
  exp: number;
  otpHash: string;
}

interface RateLimitEntry {
  failures: number;
  resetAt: number;
  lockedUntil: number | null;
}

const encoder = new TextEncoder();
const RATE_LIMIT_WINDOW_MS = 5 * 60 * 1000; // 5 minutes
const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes
const MAX_FAILURES_PER_WINDOW = 5; // Lock after 5 failed attempts
const rateLimitStore = new Map<string, RateLimitEntry>();
const consumedNonces = new Map<string, number>();

function getClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('cf-connecting-ip') ?? 'unknown';
}

function getRateScope(action: OtpAction): string {
  if (action === 'verify-admin-code') return 'code';
  if (action === 'send-login-otp') return 'password';
  if (action === 'verify-login-otp' || action === 'reset-password') return 'otp';
  return action;
}

function pruneSecurityMaps(now: number): void {
  if (rateLimitStore.size > 500) {
    for (const [k, v] of rateLimitStore.entries()) {
      if ((!v.lockedUntil || v.lockedUntil <= now) && v.resetAt <= now) rateLimitStore.delete(k);
    }
  }
  if (consumedNonces.size > 500) {
    for (const [nonce, exp] of consumedNonces.entries()) {
      if (exp <= now) consumedNonces.delete(nonce);
    }
  }
}

function createServiceClient(supabaseUrl: string, serviceRoleKey: string) {
  return createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function checkDbRateLimit(
  adminClient: ReturnType<typeof createServiceClient> | null,
  key: string
): Promise<{ allowed: true } | { allowed: false; retryAfterSec: number }> {
  const now = Date.now();
  pruneSecurityMaps(now);

  if (adminClient) {
    try {
      const { data } = await adminClient
        .from('admin_auth_rate_limits')
        .select('failures, locked_until, window_reset_at')
        .eq('rate_key', key)
        .maybeSingle();

      if (data?.locked_until) {
        const lockedUntilMs = new Date(data.locked_until).getTime();
        if (lockedUntilMs > now) {
          return {
            allowed: false,
            retryAfterSec: Math.max(1, Math.ceil((lockedUntilMs - now) / 1000)),
          };
        }
      }
      if (data && data.failures >= MAX_FAILURES_PER_WINDOW) {
        const resetAtMs = new Date(data.window_reset_at).getTime();
        if (resetAtMs > now) {
          return {
            allowed: false,
            retryAfterSec: Math.max(1, Math.ceil((resetAtMs - now) / 1000)),
          };
        }
      }
      return { allowed: true };
    } catch {
      // Fall back to in-memory store on transient DB error
    }
  }

  const entry = rateLimitStore.get(key);
  if (!entry) return { allowed: true };
  if (entry.lockedUntil && entry.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)) };
  }
  if (entry.resetAt <= now) return { allowed: true };
  if (entry.failures >= MAX_FAILURES_PER_WINDOW) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  return { allowed: true };
}

async function getActiveClientLockout(
  adminClient: ReturnType<typeof createServiceClient> | null,
  clientIp: string
): Promise<{ isLocked: boolean; remainingSeconds: number }> {
  const scopes = ['code', 'password', 'otp'];
  let maxRetrySec = 0;
  for (const scope of scopes) {
    const check = await checkDbRateLimit(adminClient, `${clientIp}:${scope}`);
    if (!check.allowed && check.retryAfterSec > maxRetrySec) {
      maxRetrySec = check.retryAfterSec;
    }
  }
  return maxRetrySec > 0
    ? { isLocked: true, remainingSeconds: maxRetrySec }
    : { isLocked: false, remainingSeconds: 0 };
}

async function recordDbRateFailure(
  adminClient: ReturnType<typeof createServiceClient> | null,
  key: string
): Promise<{ locked: boolean; retryAfterSec: number; attemptsRemaining: number }> {
  const now = Date.now();
  let nextFailures = 1;
  let windowResetAt = now + RATE_LIMIT_WINDOW_MS;
  let lockedUntil: number | null = null;

  if (adminClient) {
    try {
      const { data: existing } = await adminClient
        .from('admin_auth_rate_limits')
        .select('failures, locked_until, window_reset_at')
        .eq('rate_key', key)
        .maybeSingle();

      const prevResetMs = existing?.window_reset_at ? new Date(existing.window_reset_at).getTime() : 0;
      const prevLockedMs = existing?.locked_until ? new Date(existing.locked_until).getTime() : 0;
      const activeWindow = prevResetMs > now && prevLockedMs <= now;

      nextFailures = activeWindow ? Number(existing?.failures || 0) + 1 : 1;
      windowResetAt = activeWindow ? prevResetMs : now + RATE_LIMIT_WINDOW_MS;

      if (nextFailures >= MAX_FAILURES_PER_WINDOW) {
        lockedUntil = now + LOCKOUT_DURATION_MS;
      }

      await adminClient.from('admin_auth_rate_limits').upsert(
        {
          rate_key: key,
          failures: nextFailures,
          locked_until: lockedUntil ? new Date(lockedUntil).toISOString() : null,
          window_reset_at: new Date(windowResetAt).toISOString(),
          updated_at: new Date(now).toISOString(),
        },
        { onConflict: 'rate_key' }
      );

      if (lockedUntil) {
        return {
          locked: true,
          retryAfterSec: Math.ceil(LOCKOUT_DURATION_MS / 1000),
          attemptsRemaining: 0,
        };
      }
      return {
        locked: false,
        retryAfterSec: 0,
        attemptsRemaining: Math.max(0, MAX_FAILURES_PER_WINDOW - nextFailures),
      };
    } catch {
      // Fall back to in-memory store on transient DB error
    }
  }

  const entry = rateLimitStore.get(key);
  if (!entry || entry.resetAt <= now || (entry.lockedUntil && entry.lockedUntil <= now)) {
    nextFailures = 1;
    rateLimitStore.set(key, { failures: 1, resetAt: now + RATE_LIMIT_WINDOW_MS, lockedUntil: null });
  } else {
    entry.failures += 1;
    nextFailures = entry.failures;
    if (nextFailures >= MAX_FAILURES_PER_WINDOW) {
      entry.lockedUntil = now + LOCKOUT_DURATION_MS;
      lockedUntil = entry.lockedUntil;
    }
  }
  return lockedUntil
    ? { locked: true, retryAfterSec: Math.ceil(LOCKOUT_DURATION_MS / 1000), attemptsRemaining: 0 }
    : { locked: false, retryAfterSec: 0, attemptsRemaining: Math.max(0, MAX_FAILURES_PER_WINDOW - nextFailures) };
}

async function clearDbRateLimit(
  adminClient: ReturnType<typeof createServiceClient> | null,
  key: string
): Promise<void> {
  rateLimitStore.delete(key);
  if (!adminClient) return;
  try {
    await adminClient.from('admin_auth_rate_limits').delete().eq('rate_key', key);
  } catch {
    // Ignore cleanup errors
  }
}

function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...makeCorsHeaders(req), 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function toBase64Url(bytes: Uint8Array): string {
  const bin = String.fromCharCode(...bytes);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(padded);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function generateSixDigitOtp(): string {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

async function signPayload(secret: string, payload: unknown): Promise<string> {
  const payloadB64 = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await hmacHex(secret, payloadB64);
  return `${payloadB64}.${signature}`;
}

async function verifySignedPayload<T>(secret: string, token: string): Promise<T | null> {
  const parts = token.split('.');
  if (parts.length !== 2) return null;

  const [payloadB64, providedSig] = parts;
  const expectedSig = await hmacHex(secret, payloadB64);
  if (!constantTimeEqual(providedSig, expectedSig)) return null;

  try {
    return JSON.parse(new TextDecoder().decode(fromBase64Url(payloadB64))) as T;
  } catch {
    return null;
  }
}

async function verifyCodeGateToken(
  secret: string,
  codeToken?: string
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (!codeToken) {
    return { ok: false, message: 'Admin security code verification is required first.' };
  }
  const payload = await verifySignedPayload<CodeGatePayload>(secret, codeToken);
  if (!payload || payload.purpose !== 'code-gate') {
    return { ok: false, message: 'Invalid admin code session. Please re-enter the admin code.' };
  }
  if (Date.now() > payload.exp) {
    return { ok: false, message: 'Admin code session expired. Please re-enter the admin code.' };
  }
  return { ok: true };
}

async function createChallengeToken(
  secret: string,
  email: string,
  purpose: 'login' | 'reset',
  otp: string,
  ttlMs: number
): Promise<string> {
  const exp = Date.now() + ttlMs;
  const nonce = crypto.randomUUID();
  const otpHash = await hmacHex(secret, `${otp}:${nonce}:${email}:${purpose}:${exp}`);
  const payload: ChallengePayload = { nonce, email, purpose, exp, otpHash };
  return signPayload(secret, payload);
}

async function verifyAndConsumeChallengeToken(
  secret: string,
  token: string,
  expectedEmail: string,
  expectedPurpose: 'login' | 'reset',
  submittedOtp: string,
  adminClient: ReturnType<typeof createServiceClient> | null
): Promise<{ ok: true } | { ok: false; message: string }> {
  const payload = await verifySignedPayload<ChallengePayload>(secret, token);
  if (!payload) {
    return { ok: false, message: 'Invalid or tampered OTP session. Please request a new OTP.' };
  }

  if (payload.email !== expectedEmail || payload.purpose !== expectedPurpose) {
    return { ok: false, message: 'OTP session does not match this action.' };
  }

  const now = Date.now();
  if (now > payload.exp) {
    return { ok: false, message: 'OTP has expired. Please request a new code.' };
  }

  if (consumedNonces.has(payload.nonce)) {
    return { ok: false, message: 'This OTP has already been used. Request a new code.' };
  }

  if (adminClient) {
    try {
      const { data: usedRow } = await adminClient
        .from('admin_otp_used_nonces')
        .select('nonce')
        .eq('nonce', payload.nonce)
        .maybeSingle();
      if (usedRow) {
        return { ok: false, message: 'This OTP has already been used. Request a new code.' };
      }
    } catch {
      // Proceed with HMAC + in-memory check if DB lookup fails
    }
  }

  const cleanOtp = submittedOtp.replace(/\D/g, '');
  if (cleanOtp.length !== 6) {
    return { ok: false, message: 'Enter all 6 digits of the OTP.' };
  }

  const candidateHash = await hmacHex(
    secret,
    `${cleanOtp}:${payload.nonce}:${payload.email}:${payload.purpose}:${payload.exp}`
  );
  if (!constantTimeEqual(candidateHash, payload.otpHash)) {
    return { ok: false, message: 'Incorrect OTP code. Please check your email and try again.' };
  }

  // Mark OTP challenge as single-use in Postgres + isolate memory
  consumedNonces.set(payload.nonce, payload.exp);
  if (adminClient) {
    try {
      await adminClient.from('admin_otp_used_nonces').upsert(
        {
          nonce: payload.nonce,
          expires_at: new Date(payload.exp).toISOString(),
        },
        { onConflict: 'nonce' }
      );
      // Opportunistically clean expired nonces
      await adminClient
        .from('admin_otp_used_nonces')
        .delete()
        .lt('expires_at', new Date(now).toISOString());
    } catch {
      // Ignore non-fatal nonce persistence error
    }
  }
  return { ok: true };
}

function sanitizeFromAddress(raw?: string | null): string {
  const cleaned = (raw ?? '')
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/\s+/g, ' ');
  const isValid =
    /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(cleaned) ||
    /^[^<>]+<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>$/.test(cleaned);
  return isValid ? cleaned : 'BIGX SPORTS 360 <updates@mail.bigxsports360.com>';
}

class EmailDeliveryError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function sendOtpEmail(params: {
  resendApiKey: string;
  from: string;
  to: string;
  otp: string;
  purpose: 'login' | 'reset';
  expiresMinutes: number;
}): Promise<{ id: string }> {
  const isReset = params.purpose === 'reset';
  const subject = isReset
    ? 'Password Reset OTP — BIG X SPORTS 360'
    : 'Login Verification OTP — BIG X SPORTS 360';
  const title = isReset ? 'Reset Your Admin Password' : 'Admin Verification Code';
  const note = isReset
    ? 'Enter the 6-digit verification code below to reset your BIG X SPORTS 360 Admin password.'
    : 'Enter the 6-digit verification code below to complete your sign in to BIG X SPORTS 360 Admin.';

  const logoHtml = cachedLogoBase64
    ? `<img src="cid:bigx-logo" alt="BIG X SPORTS 360" height="36" style="display:block;height:36px;width:auto;border:0;" />`
    : `<span style="font-size:16px;font-weight:800;letter-spacing:0.04em;color:#ffffff;">BIG X <span style="color:#e11d48;">SPORTS 360</span></span>`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${subject}</title>
</head>
<body style="margin:0;padding:0;background-color:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#0f172b;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#f1f5f9;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:500px;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;">
          <tr>
            <td style="padding:22px 28px;background-color:#0f172b;border-bottom:3px solid #e11d48;">
              ${logoHtml}
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 10px;font-size:20px;line-height:1.3;font-weight:700;color:#0f172b;">
                ${title}
              </h1>
              <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#475569;">
                ${note}
              </p>
              <div style="margin:0 0 22px;padding:20px 18px;background-color:#0f172b;border-radius:12px;text-align:center;">
                <span style="display:inline-block;padding:8px 18px;border-radius:8px;background-color:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.14);font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;font-size:32px;font-weight:700;letter-spacing:8px;color:#ffffff;user-select:all;-webkit-user-select:all;-moz-user-select:all;cursor:pointer;">${params.otp}</span>
                <div style="margin-top:10px;font-size:11px;font-weight:600;color:#94a3b8;letter-spacing:0.02em;">
                  Tap or click the code above to select all &amp; copy
                </div>
              </div>
              <p style="margin:0;font-size:12px;line-height:1.6;color:#64748b;">
                This code expires in ${params.expiresMinutes} minutes. If you did not request this code, you can ignore this email.
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:16px 28px;background-color:#f8fafc;border-top:1px solid #e2e8f0;font-size:11px;line-height:1.6;color:#64748b;">
              &copy; 2026 BIG X SPORTS 360 &bull; <a href="mailto:support@bigxsports360.com" style="color:#e11d48;text-decoration:none;">support@bigxsports360.com</a>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = `BIG X SPORTS 360\n\n${title}\n\n${note}\n\nVerification Code: ${params.otp}\n\nThis code expires in ${params.expiresMinutes} minutes.\nQuestions? Contact support@bigxsports360.com`;

  const body: Record<string, unknown> = {
    from: params.from,
    to: [params.to],
    reply_to: ['support@bigxsports360.com'],
    subject,
    html,
    text,
  };

  if (cachedLogoBase64) {
    body.attachments = [
      {
        filename: 'logo.png',
        content: cachedLogoBase64,
        content_id: 'bigx-logo',
      },
    ];
  }

  const sendWithFrom = async (
    sender: string,
    includeLogo = true
  ): Promise<{ ok: boolean; status: number; data: Record<string, unknown> }> => {
    const payload: Record<string, unknown> = { ...body, from: sender };
    if (!includeLogo) {
      delete payload.attachments;
      payload.html = (payload.html as string).replace(
        /<img[^>]+cid:bigx-logo[^>]*>/i,
        `<span style="font-size:16px;font-weight:800;letter-spacing:0.04em;color:#ffffff;">BIG X <span style="color:#e11d48;">SPORTS 360</span></span>`
      );
    }
    for (let attempt = 0; attempt <= 2; attempt++) {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.resendApiKey}`,
          'Content-Type': 'application/json',
          'Idempotency-Key': `otp-${params.purpose}-${crypto.randomUUID()}`,
        },
        body: JSON.stringify(payload),
      });

      if ((res.status === 429 || res.status >= 500) && attempt < 2) {
        await sleep(500 * Math.pow(2, attempt));
        continue;
      }

      const data = await res.json().catch(() => ({}));
      return { ok: res.ok, status: res.status, data };
    }
    throw new EmailDeliveryError(502, 'Failed to dispatch OTP email after retries.');
  };

  let response = await sendWithFrom(params.from, true);

  // If attachment / content_id fails validation, retry cleanly without attachment
  if (!response.ok && response.status === 422 && cachedLogoBase64) {
    response = await sendWithFrom(params.from, false);
  }

  // If custom domain is not verified yet or from address failed validation, fall back cleanly to onboarding@resend.dev
  if (!response.ok && (response.status === 403 || response.status === 422) && !params.from.includes('onboarding@resend.dev')) {
    response = await sendWithFrom('BIGX SPORTS 360 <onboarding@resend.dev>', true);
    if (!response.ok && response.status === 422 && cachedLogoBase64) {
      response = await sendWithFrom('BIGX SPORTS 360 <onboarding@resend.dev>', false);
    }
  }

  if (!response.ok) {
    const rawMsg = typeof response.data?.message === 'string'
      ? response.data.message
      : `Resend returned HTTP ${response.status}`;
    throw new EmailDeliveryError(response.status, rawMsg);
  }

  return { id: String(response.data.id) };
}

async function resolveExpectedAdminCode(supabaseUrl: string, serviceRoleKey: string): Promise<string> {
  try {
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await adminClient
      .from('website_settings')
      .select('setting_value')
      .eq('setting_key', 'admin_security_pin')
      .maybeSingle();

    const dbPin = data?.setting_value?.trim();
    if (!error && dbPin && /^\d{6}$/.test(dbPin)) {
      return dbPin;
    }
  } catch {
    // Fall back to environment secret if DB lookup fails
  }

  return (Deno.env.get('ADMIN_ACCESS_CODE') ?? '').trim();
}

function maskEmailAddress(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return 'bi••••••••@gmail.com';
  const start = local.slice(0, 2);
  const end = local.length > 4 ? local.slice(-1) : '';
  return `${start}${'•'.repeat(8)}${end}@${domain}`;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: makeCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  const fixedAdminEmail = (Deno.env.get('ADMIN_LOGIN_EMAIL') ?? '')
    .trim()
    .toLowerCase();
  if (!fixedAdminEmail) {
    return jsonResponse(req, { error: 'ADMIN_LOGIN_EMAIL secret is not configured.' }, 500);
  }
  const maskedEmail = maskEmailAddress(fixedAdminEmail);

  let body: OtpRequest;
  try {
    const rawText = await req.text();
    if (rawText.length > 16_384) {
      return jsonResponse(req, { error: 'Request payload too large.' }, 413);
    }
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse(req, { error: 'Invalid JSON request body.' }, 400);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const resendApiKey = Deno.env.get('RESEND_API_KEY');
  const otpSecret =
    Deno.env.get('ADMIN_OTP_SECRET') || serviceRoleKey || resendApiKey;

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !resendApiKey || !otpSecret) {
    return jsonResponse(
      req,
      { error: 'Required Supabase or Resend environment secrets are not configured.' },
      500
    );
  }

  const adminClient = createServiceClient(supabaseUrl, serviceRoleKey);
  const clientIp = getClientIp(req);

  if (body.action === 'config') {
    const lockout = await getActiveClientLockout(adminClient, clientIp);
    return jsonResponse(req, { ok: true, maskedEmail, lockout });
  }

  const rateKey = `${clientIp}:${getRateScope(body.action)}`;
  const rateCheck = await checkDbRateLimit(adminClient, rateKey);
  if (!rateCheck.allowed) {
    return jsonResponse(
      req,
      {
        error: `Too many failed attempts. Please wait ${Math.ceil(rateCheck.retryAfterSec / 60)} minute(s) before trying again.`,
        locked: true,
        retryAfterSeconds: rateCheck.retryAfterSec,
        attemptsRemaining: 0,
      },
      429,
      { 'Retry-After': String(rateCheck.retryAfterSec) }
    );
  }

  // Authenticated Admin PIN Update (prevents exposing plaintext PIN to client)
  if (body.action === 'update-admin-pin') {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return jsonResponse(req, { error: 'Authentication required.' }, 401);
    }
    const callerClient = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user: caller }, error: callerErr } = await callerClient.auth.getUser();
    if (callerErr || !caller) {
      return jsonResponse(req, { error: 'Invalid or expired admin session.' }, 401);
    }
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: prof } = await adminClient
      .from('admin_profiles')
      .select('role')
      .eq('user_id', caller.id)
      .maybeSingle();
    if (!prof || (prof.role !== 'admin' && prof.role !== 'superadmin')) {
      return jsonResponse(req, { error: 'Administrator privileges required.' }, 403);
    }

    const cleanPin = (body.newPin ?? '').replace(/\D/g, '');
    if (!/^\d{6}$/.test(cleanPin)) {
      return jsonResponse(req, { error: 'Security PIN must be exactly 6 numeric digits.' }, 400);
    }
    const { error: upsertErr } = await adminClient.from('website_settings').upsert(
      {
        setting_key: 'admin_security_pin',
        setting_value: cleanPin,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'setting_key' }
    );
    if (upsertErr) {
      return jsonResponse(req, { error: 'Failed to update security PIN.' }, 500);
    }
    return jsonResponse(req, { ok: true, updated: true });
  }

  // Step 1: Server-side Admin Security Code verification
  if (body.action === 'verify-admin-code') {
    const cleanCode = (body.code ?? '').replace(/\D/g, '').slice(0, 12);
    if (cleanCode.length !== 6) {
      return jsonResponse(req, { error: 'Please enter all 6 digits of the admin code.' }, 400);
    }

    const expectedCode = await resolveExpectedAdminCode(supabaseUrl, serviceRoleKey);
    if (!expectedCode || !constantTimeEqual(cleanCode, expectedCode)) {
      const failState = await recordDbRateFailure(adminClient, rateKey);
      if (failState.locked) {
        return jsonResponse(
          req,
          {
            error: 'Too many failed attempts (5/5). Locked for 5 minutes.',
            locked: true,
            retryAfterSeconds: failState.retryAfterSec,
            attemptsRemaining: 0,
          },
          429,
          { 'Retry-After': String(failState.retryAfterSec) }
        );
      }
      return jsonResponse(
        req,
        {
          error: `Incorrect admin security code. ${failState.attemptsRemaining} attempt(s) remaining.`,
          locked: false,
          attemptsRemaining: failState.attemptsRemaining,
        },
        401
      );
    }

    await clearDbRateLimit(adminClient, rateKey);
    const codeToken = await signPayload(otpSecret, {
      purpose: 'code-gate',
      exp: Date.now() + 15 * 60 * 1000,
    } satisfies CodeGatePayload);

    return jsonResponse(req, {
      ok: true,
      codeToken,
      maskedEmail,
    });
  }

  // Require valid signed codeToken (6-digit security code verified first) on all subsequent actions
  const codeGate = await verifyCodeGateToken(otpSecret, body.codeToken);
  if (!codeGate.ok) {
    return jsonResponse(req, { error: codeGate.message }, 401);
  }

  const rawSubmitted = (body.email ?? '').trim().toLowerCase();
  if (!rawSubmitted) {
    return jsonResponse(req, { error: 'Admin email address is required.' }, 400);
  }
  if (rawSubmitted !== fixedAdminEmail && rawSubmitted !== maskedEmail.toLowerCase()) {
    return jsonResponse(
      req,
      { error: 'Unauthorized email address for admin login.' },
      403
    );
  }

  const fromAddress = body.useSandboxSender
    ? 'BIGX SPORTS 360 <onboarding@resend.dev>'
    : sanitizeFromAddress(Deno.env.get('RESEND_DEFAULT_FROM'));

  try {
    if (body.action === 'send-login-otp') {
      const password = body.password ?? '';
      if (!password || password.length > 128) {
        return jsonResponse(req, { error: 'Valid password is required.' }, 400);
      }

      const anonClient = createClient(supabaseUrl, supabaseAnonKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data: authData, error: authError } = await anonClient.auth.signInWithPassword({
        email: fixedAdminEmail,
        password,
      });

      if (authError || !authData.user) {
        const failState = await recordDbRateFailure(adminClient, rateKey);
        if (failState.locked) {
          return jsonResponse(
            req,
            {
              error: 'Too many failed password attempts (5/5). Locked for 5 minutes.',
              locked: true,
              retryAfterSeconds: failState.retryAfterSec,
              attemptsRemaining: 0,
            },
            429,
            { 'Retry-After': String(failState.retryAfterSec) }
          );
        }
        return jsonResponse(
          req,
          {
            error: `Incorrect password for admin account. ${failState.attemptsRemaining} attempt(s) remaining.`,
            locked: false,
            attemptsRemaining: failState.attemptsRemaining,
          },
          401
        );
      }

      const { data: adminProfile } = await adminClient
        .from('admin_profiles')
        .select('role')
        .eq('user_id', authData.user.id)
        .maybeSingle();

      if (!adminProfile || (adminProfile.role !== 'admin' && adminProfile.role !== 'superadmin')) {
        await recordDbRateFailure(adminClient, rateKey);
        return jsonResponse(req, { error: 'Access denied: Administrator privileges required.' }, 403);
      }

      await clearDbRateLimit(adminClient, rateKey);
      const otp = generateSixDigitOtp();
      const challengeToken = await createChallengeToken(
        otpSecret,
        fixedAdminEmail,
        'login',
        otp,
        5 * 60 * 1000
      );

      await sendOtpEmail({
        resendApiKey,
        from: fromAddress,
        to: fixedAdminEmail,
        otp,
        purpose: 'login',
        expiresMinutes: 5,
      });

      return jsonResponse(req, {
        ok: true,
        email: maskedEmail,
        challengeToken,
        expiresInSeconds: 300,
      });
    }

    if (body.action === 'verify-login-otp') {
      if (!body.challengeToken || !body.otp || body.otp.length > 12) {
        return jsonResponse(req, { error: 'OTP and verification session are required.' }, 400);
      }

      const check = await verifyAndConsumeChallengeToken(
        otpSecret,
        body.challengeToken,
        fixedAdminEmail,
        'login',
        body.otp,
        adminClient
      );
      if (!check.ok) {
        const failState = await recordDbRateFailure(adminClient, rateKey);
        if (failState.locked) {
          return jsonResponse(
            req,
            {
              error: 'Too many failed OTP attempts (5/5). Locked for 5 minutes.',
              locked: true,
              retryAfterSeconds: failState.retryAfterSec,
              attemptsRemaining: 0,
            },
            429,
            { 'Retry-After': String(failState.retryAfterSec) }
          );
        }
        return jsonResponse(
          req,
          {
            error: `${check.message} ${failState.attemptsRemaining} attempt(s) remaining.`,
            locked: false,
            attemptsRemaining: failState.attemptsRemaining,
          },
          401
        );
      }

      await clearDbRateLimit(adminClient, rateKey);
      return jsonResponse(req, { ok: true, verified: true, email: fixedAdminEmail });
    }

    if (body.action === 'send-reset-otp') {
      const otp = generateSixDigitOtp();
      const challengeToken = await createChallengeToken(
        otpSecret,
        fixedAdminEmail,
        'reset',
        otp,
        10 * 60 * 1000
      );

      await sendOtpEmail({
        resendApiKey,
        from: fromAddress,
        to: fixedAdminEmail,
        otp,
        purpose: 'reset',
        expiresMinutes: 10,
      });

      return jsonResponse(req, {
        ok: true,
        email: maskedEmail,
        challengeToken,
        expiresInSeconds: 600,
      });
    }

    if (body.action === 'reset-password') {
      if (!body.challengeToken || !body.otp || !body.newPassword) {
        return jsonResponse(
          req,
          { error: 'OTP, verification session, and new password are required.' },
          400
        );
      }

      if (body.newPassword.length < 8 || body.newPassword.length > 128) {
        return jsonResponse(
          req,
          { error: 'New password must be between 8 and 128 characters long.' },
          400
        );
      }

      const check = await verifyAndConsumeChallengeToken(
        otpSecret,
        body.challengeToken,
        fixedAdminEmail,
        'reset',
        body.otp,
        adminClient
      );
      if (!check.ok) {
        const failState = await recordDbRateFailure(adminClient, rateKey);
        if (failState.locked) {
          return jsonResponse(
            req,
            {
              error: 'Too many failed reset OTP attempts (5/5). Locked for 5 minutes.',
              locked: true,
              retryAfterSeconds: failState.retryAfterSec,
              attemptsRemaining: 0,
            },
            429,
            { 'Retry-After': String(failState.retryAfterSec) }
          );
        }
        return jsonResponse(
          req,
          {
            error: `${check.message} ${failState.attemptsRemaining} attempt(s) remaining.`,
            locked: false,
            attemptsRemaining: failState.attemptsRemaining,
          },
          401
        );
      }

      await clearDbRateLimit(adminClient, rateKey);

      const { data: usersPage, error: listErr } = await adminClient.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });
      if (listErr) {
        return jsonResponse(req, { error: 'Unable to look up admin user.' }, 500);
      }

      const existingUser = usersPage.users.find(
        (u) => (u.email ?? '').toLowerCase() === fixedAdminEmail
      );

      if (existingUser) {
        const { error: updateErr } = await adminClient.auth.admin.updateUserById(existingUser.id, {
          password: body.newPassword,
          email_confirm: true,
        });
        if (updateErr) {
          return jsonResponse(req, { error: 'Failed to update admin password.' }, 500);
        }
        await adminClient.from('admin_profiles').upsert(
          { user_id: existingUser.id, role: 'superadmin' },
          { onConflict: 'user_id' }
        );
      } else {
        const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
          email: fixedAdminEmail,
          password: body.newPassword,
          email_confirm: true,
        });
        if (createErr || !created.user) {
          return jsonResponse(
            req,
            { error: 'Failed to provision admin user.' },
            500
          );
        }
        await adminClient.from('admin_profiles').upsert(
          { user_id: created.user.id, role: 'superadmin' },
          { onConflict: 'user_id' }
        );
      }

      return jsonResponse(req, { ok: true, updated: true });
    }

    return jsonResponse(req, { error: 'Unsupported action.' }, 400);
  } catch (err) {
    if (err instanceof EmailDeliveryError) {
      return jsonResponse(
        req,
        { error: `Email delivery error (${err.status}): ${err.message}` },
        502
      );
    }
    return jsonResponse(req, { error: 'Unexpected authentication error.' }, 500);
  }
});
