// Supabase Edge Function: send-email
// Securely dispatches transactional & newsletter template emails via Resend API.
// Keeps RESEND_API_KEY strictly on the server (Deno.env), never in client Vite code.

import { createClient } from 'jsr:@supabase/supabase-js@2';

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
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-idempotency-key',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_BATCH_SIZE = 100;
const MAX_TOTAL_RECIPIENTS = 500;

interface SendEmailRequest {
  to: string | string[];
  templateId?: string;
  variables?: Record<string, string | number>;
  subject?: string;
  from?: string;
  replyTo?: string;
  idempotencyKey?: string;
  useSandboxSender?: boolean;
  mode?: 'single' | 'batch';
}

function jsonResponse(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...makeCorsHeaders(req), 'Content-Type': 'application/json' },
  });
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

function normalizeRecipients(to: string | string[] | undefined): string[] {
  const list = Array.isArray(to) ? to : typeof to === 'string' ? to.split(',') : [];
  const cleaned = list
    .map((addr) => addr.trim().toLowerCase())
    .filter((addr) => EMAIL_REGEX.test(addr));
  return Array.from(new Set(cleaned));
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchResendWithRetry(
  url: string,
  init: RequestInit,
  maxRetries = 3
): Promise<Response> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(url, init);

      // Retry only 429 (honoring Retry-After) and 5xx transient responses
      if ((res.status === 429 || res.status >= 500) && attempt < maxRetries) {
        const retryAfterRaw = res.headers.get('retry-after');
        const retryAfterSec = retryAfterRaw ? Number(retryAfterRaw) : NaN;
        const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
          ? retryAfterSec * 1000
          : 500 * Math.pow(2, attempt);
        await sleep(delayMs);
        continue;
      }

      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleep(500 * Math.pow(2, attempt));
        continue;
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Network failure calling Resend API');
}

async function verifyAdminCaller(req: Request): Promise<{ ok: true; email: string } | { ok: false; status: number; message: string }> {
  const authHeader = req.headers.get('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return {
      ok: false,
      status: 401,
      message: 'Missing Authorization token. Sign in with an authenticated Supabase Admin account.',
    };
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY');
  if (!supabaseUrl || !supabaseAnonKey) {
    return { ok: false, status: 500, message: 'Supabase environment variables are not configured in Edge Function.' };
  }

  const supabase = createClient(supabaseUrl, supabaseAnonKey, {
    global: { headers: { Authorization: authHeader } },
  });

  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError || !user) {
    return {
      ok: false,
      status: 401,
      message: 'Invalid or expired admin session. Please log in with your Supabase Admin account.',
    };
  }

  // Enforce admin_profiles RBAC fail-closed: user MUST have an explicit admin/superadmin profile
  const { data: profile, error: profileError } = await supabase
    .from('admin_profiles')
    .select('role')
    .eq('user_id', user.id)
    .maybeSingle();

  if (profileError || !profile || (profile.role !== 'admin' && profile.role !== 'superadmin')) {
    return { ok: false, status: 403, message: 'Forbidden: Administrator role required.' };
  }

  return { ok: true, email: user.email ?? 'admin@bigxsports360.com' };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: makeCorsHeaders(req) });
  }

  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method not allowed' }, 405);
  }

  const resendApiKey = Deno.env.get('RESEND_API_KEY');
  if (!resendApiKey) {
    return jsonResponse(
      req,
      { error: 'RESEND_API_KEY secret is not configured on the Edge Function.' },
      500
    );
  }

  const authCheck = await verifyAdminCaller(req);
  if (!authCheck.ok) {
    return jsonResponse(req, { error: authCheck.message }, authCheck.status);
  }

  let body: SendEmailRequest;
  try {
    const rawText = await req.text();
    if (rawText.length > 65_536) {
      return jsonResponse(req, { error: 'Request payload exceeds size limit.' }, 413);
    }
    body = JSON.parse(rawText);
  } catch {
    return jsonResponse(req, { error: 'Invalid JSON request body.' }, 400);
  }

  const recipients = normalizeRecipients(body.to);
  if (recipients.length === 0) {
    return jsonResponse(req, { error: 'Provide at least one valid recipient email address.' }, 400);
  }
  if (recipients.length > MAX_TOTAL_RECIPIENTS) {
    return jsonResponse(req, { error: `Maximum ${MAX_TOTAL_RECIPIENTS} recipients allowed per dispatch.` }, 400);
  }
  if (body.subject && body.subject.trim().length > 200) {
    return jsonResponse(req, { error: 'Subject must be 200 characters or fewer.' }, 400);
  }

  const templateId = (body.templateId || 'admin-notification').trim().slice(0, 64);
  const defaultFrom = sanitizeFromAddress(Deno.env.get('RESEND_DEFAULT_FROM'));
  const fromAddress = body.useSandboxSender
    ? 'BIGX SPORTS 360 <onboarding@resend.dev>'
    : sanitizeFromAddress(body.from?.trim() || defaultFrom);
  const replyTo = body.replyTo?.trim() || Deno.env.get('RESEND_DEFAULT_REPLY_TO') || 'support@bigxsports360.com';
  const idempotencyKey = body.idempotencyKey?.trim() || req.headers.get('x-idempotency-key')?.trim();

  const variables: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(body.variables ?? {})) {
    const safeKey = String(k).slice(0, 64);
    variables[safeKey] = typeof v === 'number' ? v : String(v ?? '').replace(/[<>]/g, '').slice(0, 2000);
  }
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${resendApiKey}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  const shouldBatch = body.mode === 'batch' || recipients.length > 1;

  try {
    if (!shouldBatch) {
      const payload: Record<string, unknown> = {
        from: fromAddress,
        to: recipients,
        reply_to: [replyTo],
        template: {
          id: templateId,
          variables,
        },
      };
      if (body.subject?.trim()) {
        payload.subject = body.subject.trim();
      }

      const res = await fetchResendWithRetry('https://api.resend.com/emails', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      const result = await res.json();
      if (!res.ok) {
        return jsonResponse(
          req,
          { error: result?.message || 'Resend API rejected request' },
          res.status
        );
      }

      return jsonResponse(req, {
        ok: true,
        id: result.id,
        templateId,
        from: fromAddress,
        recipientCount: recipients.length,
        sentBy: authCheck.email,
      });
    }

    // Batch send individualized emails so recipients never see other addresses
    const sentIds: string[] = [];
    for (let i = 0; i < recipients.length; i += MAX_BATCH_SIZE) {
      const chunk = recipients.slice(i, i + MAX_BATCH_SIZE);
      const batchPayload = chunk.map((recipient) => {
        const item: Record<string, unknown> = {
          from: fromAddress,
          to: [recipient],
          reply_to: [replyTo],
          template: {
            id: templateId,
            variables,
          },
        };
        if (body.subject?.trim()) {
          item.subject = body.subject.trim();
        }
        return item;
      });

      const batchHeaders = { ...headers };
      if (idempotencyKey) {
        batchHeaders['Idempotency-Key'] = `${idempotencyKey}-${i}`;
      }

      const res = await fetchResendWithRetry('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: batchHeaders,
        body: JSON.stringify(batchPayload),
      });

      const result = await res.json();
      if (!res.ok) {
        return jsonResponse(
          req,
          { error: result?.message || 'Resend batch API failed', sentIds },
          res.status
        );
      }

      if (Array.isArray(result?.data)) {
        for (const entry of result.data) {
          if (entry?.id) sentIds.push(entry.id);
        }
      }
    }

    return jsonResponse(req, {
      ok: true,
      ids: sentIds,
      templateId,
      from: fromAddress,
      recipientCount: recipients.length,
      sentBy: authCheck.email,
    });
  } catch {
    return jsonResponse(req, { error: 'Unexpected email dispatch error.' }, 500);
  }
});
