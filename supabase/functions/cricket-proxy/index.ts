// Supabase Edge Function: cricket-proxy
// Centralized, Shared-Cache EntitySport Proxy for BIG X SPORTS 360:
// - Keeps ENTITYSPORT_API_TOKEN strictly server-side (never exposed to browser)
// - L1 In-Memory Isolate Cache + Singleflight Stampede Protection + L2 PostgreSQL Persistent Cache
// - Configurable Section 9 TTLs via `cricket_cache_config`
// - Dynamic Match-Status TTLs (Live 15-30s, Upcoming 15m, Completed/Cancelled 24h)
// - Stale-While-Revalidate, Stale-If-Error, Conditional ETag, Quota Guard & Circuit Breaker

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

type CacheGroup =
  | 'live_scores'
  | 'live_commentary'
  | 'live_scorecard'
  | 'live_ball_event'
  | 'live_odds'
  | 'upcoming_matches'
  | 'completed_matches'
  | 'playing_xi'
  | 'player_stats'
  | 'rankings'
  | 'competitions'
  | 'team_info';

interface CacheConfigEntry {
  ttlSeconds: number;
  staleSeconds: number;
  dailyQuotaLimit: number;
}

interface L1Entry {
  payload: unknown;
  etag?: string | null;
  cachedAt: number;
  expiresAt: number;
  staleUntil: number;
}

const DEFAULT_CONFIG: Record<CacheGroup, CacheConfigEntry> = {
  live_scores: { ttlSeconds: 20, staleSeconds: 600, dailyQuotaLimit: 50000 },
  live_commentary: { ttlSeconds: 20, staleSeconds: 600, dailyQuotaLimit: 50000 },
  live_scorecard: { ttlSeconds: 30, staleSeconds: 900, dailyQuotaLimit: 50000 },
  live_ball_event: { ttlSeconds: 15, staleSeconds: 300, dailyQuotaLimit: 50000 },
  live_odds: { ttlSeconds: 20, staleSeconds: 300, dailyQuotaLimit: 50000 },
  upcoming_matches: { ttlSeconds: 900, staleSeconds: 7200, dailyQuotaLimit: 50000 },
  completed_matches: { ttlSeconds: 86400, staleSeconds: 604800, dailyQuotaLimit: 50000 },
  playing_xi: { ttlSeconds: 300, staleSeconds: 3600, dailyQuotaLimit: 50000 },
  player_stats: { ttlSeconds: 86400, staleSeconds: 604800, dailyQuotaLimit: 50000 },
  rankings: { ttlSeconds: 86400, staleSeconds: 604800, dailyQuotaLimit: 50000 },
  competitions: { ttlSeconds: 21600, staleSeconds: 86400, dailyQuotaLimit: 50000 },
  team_info: { ttlSeconds: 604800, staleSeconds: 2592000, dailyQuotaLimit: 50000 },
};

const API_BASE = 'https://rest.entitysport.com/exchange';
const API_V2_BASE = 'https://rest.entitysport.com/v2';
const UPSTREAM_TIMEOUT_MS = 8500;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQ = 180;
const NEGATIVE_403_TTL_MS = 30 * 60 * 1000;

const l1Cache = new Map<string, L1Entry>();
const inFlight = new Map<string, Promise<{ payload: unknown; etag?: string | null; cachedAt: number; expiresAt: number; staleUntil: number; source: 'upstream' | 'cache' | 'stale' }>>();
const restrictedUntilMap = new Map<string, number>();
const ipBuckets = new Map<string, { count: number; resetAt: number }>();

let cachedConfigMap: Record<CacheGroup, CacheConfigEntry> = { ...DEFAULT_CONFIG };
let configExpiresAt = 0;

// Circuit breaker state
let consecutiveUpstreamFailures = 0;
let circuitOpenUntil = 0;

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

function runBackground(promise: Promise<unknown>): void {
  const safe = promise.catch(() => {});
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(safe);
  }
}

function makeCorsHeaders(req: Request): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': resolveCorsOrigin(req),
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
}

function getClientIp(req: Request): string {
  const fwd = req.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return req.headers.get('cf-connecting-ip') ?? 'unknown';
}

function enforceIpRateLimit(ip: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
  const now = Date.now();
  if (ipBuckets.size > 1000) {
    for (const [k, v] of ipBuckets.entries()) {
      if (v.resetAt <= now) ipBuckets.delete(k);
    }
  }
  const entry = ipBuckets.get(ip);
  if (!entry || entry.resetAt <= now) {
    ipBuckets.set(ip, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return { allowed: true };
  }
  if (entry.count >= RATE_MAX_REQ) {
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
  }
  entry.count += 1;
  return { allowed: true };
}

// Strict endpoint allowlist & query validation (blocks SSRF / path traversal / abuse)
function validateEndpoint(rawEndpoint: string, rawParams: Record<string, unknown>): {
  ok: true;
  endpoint: string;
  params: Record<string, string>;
  cacheGroup: CacheGroup;
} | { ok: false; message: string } {
  const endpoint = (rawEndpoint || '').trim();
  if (!endpoint.startsWith('/') || endpoint.includes('..') || endpoint.includes('//') || endpoint.length > 140) {
    return { ok: false, message: 'Invalid endpoint path.' };
  }

  let cacheGroup: CacheGroup | null = null;
  if (endpoint === '/matches') {
    const st = String(rawParams?.status || '');
    if (st === '3') cacheGroup = 'live_scores';
    else if (st === '2') cacheGroup = 'completed_matches';
    else cacheGroup = 'upcoming_matches';
  } else if (/^\/matches\/\d+\/info$/.test(endpoint)) {
    cacheGroup = 'live_scorecard';
  } else if (/^\/matches\/\d+\/scorecard$/.test(endpoint)) {
    cacheGroup = 'live_scorecard';
  } else if (/^\/matches\/\d+\/live$/.test(endpoint)) {
    cacheGroup = 'live_scores';
  } else if (/^\/matches\/\d+\/innings\/\d+\/commentary$/.test(endpoint)) {
    cacheGroup = 'live_commentary';
  } else if (/^\/matches\/\d+\/ballevent$/.test(endpoint)) {
    cacheGroup = 'live_ball_event';
  } else if (/^\/matches\/\d+\/(odds|settleodds)$/.test(endpoint)) {
    cacheGroup = endpoint.endsWith('/settleodds') ? 'completed_matches' : 'live_odds';
  } else if (endpoint === '/matchesmultiodds') {
    cacheGroup = 'live_odds';
  } else if (/^\/matches\/\d+\/(wagons|statistics)$/.test(endpoint)) {
    cacheGroup = 'live_scorecard';
  } else if (endpoint === '/competitions' || /^\/competitions\/\d+\/(info|squads)$/.test(endpoint)) {
    cacheGroup = 'competitions';
  } else if (/^\/competitions\/\d+\/(matches|stats(\/[a-zA-Z0-9_%-]+)?)$/.test(endpoint)) {
    cacheGroup = 'competitions';
  } else if (endpoint === '/teams' || /^\/teams\/\d+(\/(matches|player))?$/.test(endpoint)) {
    cacheGroup = endpoint.endsWith('/matches') ? 'upcoming_matches' : 'team_info';
  } else if (endpoint === '/players' || /^\/players\/\d+(\/stats)?$/.test(endpoint)) {
    cacheGroup = 'player_stats';
  } else if (endpoint === '/iccranks') {
    cacheGroup = 'rankings';
  }

  if (!cacheGroup) {
    return { ok: false, message: 'Endpoint is not on the approved allowlist.' };
  }

  const ALLOWED_PARAMS = new Set(['status', 'paged', 'per_page', 'order', 'match_id', 'format', 'search']);
  const sanitizedParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawParams || {})) {
    if (!ALLOWED_PARAMS.has(k) || v === undefined || v === null) continue;
    const strVal = String(v).trim();
    if (!strVal || strVal.length > 200) continue;
    if (k === 'paged' || k === 'per_page') {
      if (!/^\d{1,4}$/.test(strVal)) continue;
      if (k === 'per_page' && Number(strVal) > 50) {
        sanitizedParams[k] = '50';
        continue;
      }
    } else if (k === 'status') {
      if (!/^(?:\d{1,4}|live|fixture|result|upcoming|completed)$/i.test(strVal)) continue;
      sanitizedParams[k] = strVal.toLowerCase();
      continue;
    }
    if (k === 'match_id' && !/^\d+(,\d+){0,19}$/.test(strVal)) {
      return { ok: false, message: 'Invalid match_id parameter.' };
    }
    sanitizedParams[k] = strVal;
  }

  return { ok: true, endpoint, params: sanitizedParams, cacheGroup };
}

function buildCacheKey(endpoint: string, params: Record<string, string>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return sorted ? `${endpoint}?${sorted}` : endpoint;
}

async function getCacheConfig(adminClient: SupabaseClient | null): Promise<Record<CacheGroup, CacheConfigEntry>> {
  const now = Date.now();
  if (now < configExpiresAt || !adminClient) {
    return cachedConfigMap;
  }
  try {
    const { data, error } = await adminClient
      .from('cricket_cache_config')
      .select('endpoint_group, ttl_seconds, stale_seconds, daily_quota_limit');
    if (!error && Array.isArray(data)) {
      const next = { ...DEFAULT_CONFIG };
      for (const row of data) {
        const grp = row.endpoint_group as CacheGroup;
        if (grp && next[grp]) {
          next[grp] = {
            ttlSeconds: Math.max(5, Number(row.ttl_seconds) || next[grp].ttlSeconds),
            staleSeconds: Math.max(30, Number(row.stale_seconds) || next[grp].staleSeconds),
            dailyQuotaLimit: Math.max(100, Number(row.daily_quota_limit) || next[grp].dailyQuotaLimit),
          };
        }
      }
      cachedConfigMap = next;
    }
    configExpiresAt = now + 5 * 60 * 1000;
  } catch {
    configExpiresAt = now + 60 * 1000;
  }
  return cachedConfigMap;
}

function adjustTtlByMatchStatus(
  endpoint: string,
  payload: unknown,
  baseConfig: CacheConfigEntry,
  cfgMap: Record<CacheGroup, CacheConfigEntry>
): { ttlMs: number; staleMs: number } {
  if (/^\/matches\/\d+\/(info|scorecard|live|odds|ballevent)$/.test(endpoint) && payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const info = (obj.match_info as Record<string, unknown>) || obj;
    const status = Number(info?.status);
    if (status === 2 || status === 4) {
      // Completed or cancelled match -> 24h
      return {
        ttlMs: cfgMap.completed_matches.ttlSeconds * 1000,
        staleMs: cfgMap.completed_matches.staleSeconds * 1000,
      };
    }
    if (status === 1) {
      // Upcoming match -> 15m
      return {
        ttlMs: cfgMap.upcoming_matches.ttlSeconds * 1000,
        staleMs: cfgMap.upcoming_matches.staleSeconds * 1000,
      };
    }
  }
  return {
    ttlMs: baseConfig.ttlSeconds * 1000,
    staleMs: baseConfig.staleSeconds * 1000,
  };
}

async function recordMetric(
  adminClient: SupabaseClient | null,
  field: 'upstream_hits' | 'cache_hits' | 'stale_serves' | 'error_count'
): Promise<void> {
  if (!adminClient) return;
  const today = new Date().toISOString().slice(0, 10);
  try {
    const { data } = await adminClient
      .from('cricket_api_metrics')
      .select('upstream_hits, cache_hits, stale_serves, error_count')
      .eq('metric_date', today)
      .maybeSingle();

    const row = {
      metric_date: today,
      upstream_hits: Number(data?.upstream_hits || 0) + (field === 'upstream_hits' ? 1 : 0),
      cache_hits: Number(data?.cache_hits || 0) + (field === 'cache_hits' ? 1 : 0),
      stale_serves: Number(data?.stale_serves || 0) + (field === 'stale_serves' ? 1 : 0),
      error_count: Number(data?.error_count || 0) + (field === 'error_count' ? 1 : 0),
      updated_at: new Date().toISOString(),
    };
    await adminClient.from('cricket_api_metrics').upsert(row, { onConflict: 'metric_date' });
  } catch {
    // Non-fatal telemetry failure
  }
}

async function isDailyQuotaExceeded(
  adminClient: SupabaseClient | null,
  limit: number
): Promise<boolean> {
  if (!adminClient) return false;
  try {
    const today = new Date().toISOString().slice(0, 10);
    const { data } = await adminClient
      .from('cricket_api_metrics')
      .select('upstream_hits')
      .eq('metric_date', today)
      .maybeSingle();
    return Number(data?.upstream_hits || 0) >= limit;
  } catch {
    return false;
  }
}

class UpstreamError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function fetchSingleUpstreamUrl(
  baseUrl: string,
  endpoint: string,
  params: Record<string, string>,
  token: string,
  ifNoneMatch?: string | null
): Promise<{ notModified: true } | { notModified: false; payload: unknown; etag: string | null }> {
  const url = new URL(`${baseUrl}${endpoint}`);
  url.searchParams.set('token', token);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    try {
      const headers: Record<string, string> = {};
      if (ifNoneMatch) headers['If-None-Match'] = ifNoneMatch;

      const res = await fetch(url.toString(), { signal: controller.signal, headers });
      if (res.status === 304) {
        return { notModified: true };
      }
      if (!res.ok) {
        throw new UpstreamError(res.status, `Upstream returned HTTP ${res.status}`);
      }
      const json = await res.json();
      if (json?.status !== 'ok') {
        throw new UpstreamError(502, `Upstream status: ${String(json?.status || 'error')}`);
      }
      const etag = res.headers.get('etag') || (typeof json?.etag === 'string' ? json.etag : null);
      return { notModified: false, payload: json.response, etag };
    } catch (err) {
      if (err instanceof UpstreamError && err.status >= 400 && err.status < 500) {
        throw err;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 400));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new UpstreamError(502, 'Upstream cricket feed unavailable');
}

async function fetchUpstream(
  endpoint: string,
  params: Record<string, string>,
  token: string,
  ifNoneMatch?: string | null
): Promise<{ notModified: true } | { notModified: false; payload: unknown; etag: string | null }> {
  try {
    return await fetchSingleUpstreamUrl(API_BASE, endpoint, params, token, ifNoneMatch);
  } catch (err) {
    // EntitySport serves Wagon Wheel data under /v2/matches/{id}/wagons on some plans
    if (/^\/matches\/\d+\/wagons$/.test(endpoint) && err instanceof UpstreamError) {
      return await fetchSingleUpstreamUrl(API_V2_BASE, endpoint, params, token, ifNoneMatch);
    }
    throw err;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const corsHeaders = makeCorsHeaders(req);
  const respond = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...corsHeaders, 'Content-Type': 'application/json', ...extraHeaders },
    });

  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return respond({ ok: false, error: 'Method not allowed' }, 405);
  }

  const ip = getClientIp(req);
  const rate = enforceIpRateLimit(ip);
  if (!rate.allowed) {
    return respond(
      { ok: false, error: 'Rate limit exceeded. Please slow down.' },
      429,
      { 'Retry-After': String(rate.retryAfterSec) }
    );
  }

  const token = (Deno.env.get('ENTITYSPORT_API_TOKEN') || '').trim();
  if (!token) {
    return respond({ ok: false, error: 'Cricket API secret is not configured on the server.' }, 500);
  }

  let rawBody: { endpoint?: string; params?: Record<string, unknown>; bypassCache?: boolean };
  try {
    rawBody = await req.json();
  } catch {
    return respond({ ok: false, error: 'Invalid JSON request body.' }, 400);
  }

  const check = validateEndpoint(rawBody.endpoint || '', rawBody.params || {});
  if (!check.ok) {
    return respond({ ok: false, error: check.message }, 400);
  }

  const { endpoint, params, cacheGroup } = check;
  const cacheKey = buildCacheKey(endpoint, params);
  const now = Date.now();

  const blockedUntil = restrictedUntilMap.get(cacheKey);
  if (blockedUntil && now < blockedUntil) {
    return respond({ ok: false, error: 'This cricket endpoint is not enabled on the current API plan.' }, 403);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  const adminClient =
    supabaseUrl && serviceKey
      ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
      : null;

  const cfgMap = await getCacheConfig(adminClient);
  const groupCfg = cfgMap[cacheGroup];
  const bypass = Boolean(rawBody.bypassCache) && cacheGroup !== 'completed_matches';

  // 1. L1 In-Memory Isolate Cache
  const l1 = l1Cache.get(cacheKey);
  if (!bypass && l1 && now < l1.expiresAt) {
    runBackground(recordMetric(adminClient, 'cache_hits'));
    const maxAge = Math.max(5, Math.floor((l1.expiresAt - now) / 1000));
    return respond(
      {
        ok: true,
        data: l1.payload,
        cachedAt: l1.cachedAt,
        expiresAt: l1.expiresAt,
        isStale: false,
        source: 'cache',
      },
      200,
      {
        'X-Cache': 'L1-HIT',
        'Cache-Control': `public, max-age=${maxAge}, stale-while-revalidate=${groupCfg.staleSeconds}`,
      }
    );
  }

  // 2. L2 Shared Persistent Supabase PostgreSQL Cache
  let l2StaleCandidate: L1Entry | null = l1 && now < l1.staleUntil ? l1 : null;
  if (!bypass && adminClient) {
    try {
      const { data: dbRow } = await adminClient
        .from('cricket_api_cache')
        .select('payload, etag, expires_at, stale_until, updated_at')
        .eq('cache_key', cacheKey)
        .maybeSingle();

      if (dbRow?.payload !== undefined) {
        const expMs = new Date(dbRow.expires_at).getTime();
        const staleMs = new Date(dbRow.stale_until).getTime();
        const updatedMs = new Date(dbRow.updated_at).getTime();
        const entry: L1Entry = {
          payload: dbRow.payload,
          etag: dbRow.etag,
          cachedAt: updatedMs,
          expiresAt: expMs,
          staleUntil: staleMs,
        };

        if (now < expMs) {
          l1Cache.set(cacheKey, entry);
          runBackground(recordMetric(adminClient, 'cache_hits'));
          const maxAge = Math.max(5, Math.floor((expMs - now) / 1000));
          return respond(
            {
              ok: true,
              data: entry.payload,
              cachedAt: entry.cachedAt,
              expiresAt: entry.expiresAt,
              isStale: false,
              source: 'cache',
            },
            200,
            {
              'X-Cache': 'L2-HIT',
              'Cache-Control': `public, max-age=${maxAge}, stale-while-revalidate=${groupCfg.staleSeconds}`,
            }
          );
        }
        if (now < staleMs) {
          l2StaleCandidate = entry;
        }
      }
    } catch {
      // Proceed cleanly to upstream fetch
    }
  }

  // 3. Circuit Breaker or Quota Cap Check -> serve stale cleanly if available
  const quotaEnvLimit = Number(Deno.env.get('ENTITYSPORT_DAILY_QUOTA_LIMIT') || groupCfg.dailyQuotaLimit);
  if (now < circuitOpenUntil || (await isDailyQuotaExceeded(adminClient, quotaEnvLimit))) {
    if (l2StaleCandidate) {
      runBackground(recordMetric(adminClient, 'stale_serves'));
      return respond(
        {
          ok: true,
          data: l2StaleCandidate.payload,
          cachedAt: l2StaleCandidate.cachedAt,
          expiresAt: l2StaleCandidate.expiresAt,
          isStale: true,
          source: 'stale',
        },
        200,
        { 'X-Cache': 'STALE-CIRCUIT', 'Cache-Control': 'public, max-age=15' }
      );
    }
    return respond(
      { ok: false, error: 'Live cricket data temporarily paused due to API rate/quota protection.' },
      503
    );
  }

  // 4. Singleflight In-Flight Deduplication + Upstream Fetch + L2 Write
  let pending = inFlight.get(cacheKey);
  if (!pending) {
    pending = (async () => {
      try {
        const upRes = await fetchUpstream(endpoint, params, token, l2StaleCandidate?.etag);
        consecutiveUpstreamFailures = 0;

        let payload: unknown;
        let etag: string | null = l2StaleCandidate?.etag ?? null;
        if (upRes.notModified && l2StaleCandidate) {
          payload = l2StaleCandidate.payload;
        } else if (!upRes.notModified) {
          payload = upRes.payload;
          etag = upRes.etag;
        }

        const { ttlMs, staleMs } = adjustTtlByMatchStatus(endpoint, payload, groupCfg, cfgMap);
        const ts = Date.now();
        const entry: L1Entry = {
          payload,
          etag,
          cachedAt: ts,
          expiresAt: ts + ttlMs,
          staleUntil: ts + ttlMs + staleMs,
        };
        l1Cache.set(cacheKey, entry);

        if (adminClient) {
          runBackground(
            Promise.all([
              adminClient
                .from('cricket_api_cache')
                .upsert(
                  {
                    cache_key: cacheKey,
                    endpoint,
                    payload,
                    etag,
                    expires_at: new Date(entry.expiresAt).toISOString(),
                    stale_until: new Date(entry.staleUntil).toISOString(),
                    last_error: null,
                    updated_at: new Date(ts).toISOString(),
                  },
                  { onConflict: 'cache_key' }
                )
                .then(() => {}),
              recordMetric(adminClient, 'upstream_hits'),
            ])
          );
        }

        return { ...entry, source: 'upstream' as const };
      } catch (err) {
        if (err instanceof UpstreamError && err.status === 403) {
          restrictedUntilMap.set(cacheKey, Date.now() + NEGATIVE_403_TTL_MS);
          throw err;
        }
        consecutiveUpstreamFailures += 1;
        if (consecutiveUpstreamFailures >= 4) {
          circuitOpenUntil = Date.now() + 60_000;
        }
        runBackground(recordMetric(adminClient, 'error_count'));

        if (l2StaleCandidate) {
          runBackground(recordMetric(adminClient, 'stale_serves'));
          return { ...l2StaleCandidate, source: 'stale' as const };
        }
        throw err;
      }
    })().finally(() => {
      inFlight.delete(cacheKey);
    });

    inFlight.set(cacheKey, pending);
  }

  try {
    const result = await pending;
    const isStale = result.source === 'stale';
    const maxAge = isStale ? 15 : Math.max(5, Math.floor((result.expiresAt - Date.now()) / 1000));
    return respond(
      {
        ok: true,
        data: result.payload,
        cachedAt: result.cachedAt,
        expiresAt: result.expiresAt,
        isStale,
        source: result.source,
      },
      200,
      {
        'X-Cache': isStale ? 'STALE-FALLBACK' : 'MISS',
        'Cache-Control': `public, max-age=${maxAge}, stale-while-revalidate=${groupCfg.staleSeconds}`,
      }
    );
  } catch (err) {
    if (err instanceof UpstreamError) {
      return respond({ ok: false, error: 'Live cricket service error.' }, err.status === 403 ? 403 : 502);
    }
    return respond({ ok: false, error: 'Unable to fetch cricket data right now.' }, 502);
  }
});
