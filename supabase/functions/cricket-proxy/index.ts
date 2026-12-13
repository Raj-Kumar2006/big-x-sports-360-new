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
  live_scores: { ttlSeconds: 1, staleSeconds: 600, dailyQuotaLimit: 50000 },
  live_commentary: { ttlSeconds: 2, staleSeconds: 600, dailyQuotaLimit: 50000 },
  live_scorecard: { ttlSeconds: 1, staleSeconds: 900, dailyQuotaLimit: 50000 },
  live_ball_event: { ttlSeconds: 1, staleSeconds: 300, dailyQuotaLimit: 50000 },
  live_odds: { ttlSeconds: 2, staleSeconds: 300, dailyQuotaLimit: 50000 },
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
const UPSTREAM_TIMEOUT_MS = 5000;
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQ = 360;
const NEGATIVE_403_TTL_MS = 30 * 60 * 1000;

const l1Cache = new Map<string, L1Entry & { fingerprint?: string }>();
const inFlight = new Map<string, Promise<{ payload: unknown; etag?: string | null; cachedAt: number; expiresAt: number; staleUntil: number; source: 'upstream' | 'cache' | 'stale' }>>();
const restrictedUntilMap = new Map<string, number>();
const ipBuckets = new Map<string, { count: number; resetAt: number }>();

let cachedConfigMap: Record<CacheGroup, CacheConfigEntry> = { ...DEFAULT_CONFIG };
let configExpiresAt = 0;
let configLoadedOnce = false;

// Batched telemetry state so concurrent cache hits never saturate Postgres
const pendingMetrics = { upstream_hits: 0, cache_hits: 0, stale_serves: 0, error_count: 0 };
let lastMetricFlushAt = 0;
let metricFlushInFlight = false;

// In-memory quota & singleton client so live score misses have 0ms DB pre-flight latency
let sharedAdminClient: SupabaseClient | null | undefined;
let cachedQuotaDate = '';
let cachedDailyUpstreamHits = 0;
let quotaRefreshScheduledAt = 0;

// Circuit breaker state
let consecutiveUpstreamFailures = 0;
let circuitOpenUntil = 0;

function isLiveCacheGroup(group: CacheGroup): boolean {
  return (
    group === 'live_scores' ||
    group === 'live_commentary' ||
    group === 'live_scorecard' ||
    group === 'live_ball_event' ||
    group === 'live_odds'
  );
}

function getAdminClient(): SupabaseClient | null {
  if (sharedAdminClient !== undefined) return sharedAdminClient;
  const supabaseUrl = Deno.env.get('SUPABASE_URL');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  sharedAdminClient =
    supabaseUrl && serviceKey
      ? createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
      : null;
  return sharedAdminClient;
}

function computeLiveFingerprint(endpoint: string, payload: unknown): string {
  if (!payload || typeof payload !== 'object') return '';
  const obj = payload as Record<string, unknown>;
  if (endpoint === '/matches' && Array.isArray(obj.items)) {
    return (obj.items as Array<Record<string, unknown>>)
      .slice(0, 20)
      .map((m) => {
        const ta = m.teama as Record<string, unknown> | undefined;
        const tb = m.teamb as Record<string, unknown> | undefined;
        return `${m.match_id}:${m.status}:${m.status_note || ''}:${ta?.scores_full || ''}:${tb?.scores_full || ''}`;
      })
      .join('|');
  }
  if (/^\/matches\/\d+\/(info|live|scorecard)$/.test(endpoint)) {
    const info = (obj.match_info as Record<string, unknown>) || obj;
    const live = (obj.live as Record<string, unknown>) || obj;
    const ls = (live.live_score as Record<string, unknown>) || {};
    const bats = Array.isArray(live.batsmen) ? (live.batsmen as Array<Record<string, unknown>>) : [];
    const bowls = Array.isArray(live.bowlers) ? (live.bowlers as Array<Record<string, unknown>>) : [];
    const comms = Array.isArray(live.commentaries) ? (live.commentaries as Array<Record<string, unknown>>) : [];
    const lastComm = comms.length > 0 ? comms[comms.length - 1] : null;
    const firstComm = comms.length > 0 ? comms[0] : null;
    const ta = info.teama as Record<string, unknown> | undefined;
    const tb = info.teamb as Record<string, unknown> | undefined;
    return [
      info.status,
      info.status_note,
      ta?.scores_full,
      tb?.scores_full,
      ls.runs,
      ls.wickets,
      ls.overs,
      bats[0]?.runs,
      bats[0]?.balls_faced,
      bats[1]?.runs,
      bowls[0]?.overs,
      bowls[0]?.runs_conceded,
      bowls[0]?.wickets,
      comms.length,
      lastComm?.event_id || `${lastComm?.over}.${lastComm?.ball}`,
      firstComm?.event_id || `${firstComm?.over}.${firstComm?.ball}`,
    ].join('|');
  }
  if (/^\/matches\/\d+\/ballevent$/.test(endpoint)) {
    return String(obj.ball_event || '');
  }
  return '';
}

async function broadcastRealtimeIfLiveChanged(
  adminClient: SupabaseClient | null,
  endpoint: string,
  params: Record<string, string>,
  payload: unknown
): Promise<void> {
  if (!adminClient || !payload || typeof payload !== 'object') return;
  try {
    if (endpoint === '/matches' && params.status === '3') {
      const ch = adminClient.channel('entitysport_live_matches');
      await ch.send({ type: 'broadcast', event: 'live_list_update', payload });
      await adminClient.removeChannel(ch);
      return;
    }
    const match = endpoint.match(/^\/matches\/(\d+)\/(info|live|ballevent|odds)$/);
    if (match) {
      const matchId = match[1];
      const obj = payload as Record<string, unknown>;
      const info = (obj.match_info as Record<string, unknown>) || obj;
      const status = Number(info?.status);
      // Broadcast active live updates (and final completion transitions)
      if (!status || status === 3 || status === 2 || status === 4) {
        const ch = adminClient.channel(`entitysport_push_${matchId}`);
        await ch.send({
          type: 'broadcast',
          event: 'match_update',
          payload: { ...obj, match_id: Number(matchId), _sourceEndpoint: endpoint },
        });
        await adminClient.removeChannel(ch);
      }
    }
  } catch {
    // Non-fatal realtime broadcast failure
  }
}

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
  } else if (endpoint === '/weather') {
    cacheGroup = 'upcoming_matches';
  }

  if (!cacheGroup) {
    return { ok: false, message: 'Endpoint is not on the approved allowlist.' };
  }

  const ALLOWED_PARAMS = new Set(['status', 'paged', 'per_page', 'order', 'match_id', 'format', 'search', 'city', 'country']);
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

async function refreshCacheConfig(adminClient: SupabaseClient): Promise<void> {
  try {
    const { data, error } = await adminClient
      .from('cricket_cache_config')
      .select('endpoint_group, ttl_seconds, stale_seconds, daily_quota_limit');
    if (!error && Array.isArray(data)) {
      const next = { ...DEFAULT_CONFIG };
      for (const row of data) {
        const grp = row.endpoint_group as CacheGroup;
        if (grp && next[grp]) {
          const dbTtl = Number(row.ttl_seconds);
          const resolvedTtl = isLiveCacheGroup(grp)
            ? (dbTtl > 12 ? dbTtl : Math.min(next[grp].ttlSeconds, Math.max(1, dbTtl || next[grp].ttlSeconds)))
            : Math.max(1, dbTtl || next[grp].ttlSeconds);
          next[grp] = {
            ttlSeconds: resolvedTtl,
            staleSeconds: Math.max(30, Number(row.stale_seconds) || next[grp].staleSeconds),
            dailyQuotaLimit: Math.max(100, Number(row.daily_quota_limit) || next[grp].dailyQuotaLimit),
          };
        }
      }
      cachedConfigMap = next;
    }
    configLoadedOnce = true;
  } catch {
    configExpiresAt = Date.now() + 60 * 1000;
  }
}

async function getCacheConfig(adminClient: SupabaseClient | null): Promise<Record<CacheGroup, CacheConfigEntry>> {
  const now = Date.now();
  if (now < configExpiresAt || !adminClient) {
    return cachedConfigMap;
  }
  configExpiresAt = now + 5 * 60 * 1000;
  if (configLoadedOnce) {
    // Non-blocking refresh after warm boot so live calls never pause for config DB read
    runBackground(refreshCacheConfig(adminClient));
    return cachedConfigMap;
  }
  await refreshCacheConfig(adminClient);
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
  pendingMetrics[field] += 1;

  const now = Date.now();
  const totalPending =
    pendingMetrics.upstream_hits +
    pendingMetrics.cache_hits +
    pendingMetrics.stale_serves +
    pendingMetrics.error_count;

  if (metricFlushInFlight || (now - lastMetricFlushAt < 10_000 && totalPending < 25)) {
    return;
  }

  metricFlushInFlight = true;
  lastMetricFlushAt = now;
  const delta = { ...pendingMetrics };
  pendingMetrics.upstream_hits = 0;
  pendingMetrics.cache_hits = 0;
  pendingMetrics.stale_serves = 0;
  pendingMetrics.error_count = 0;

  const today = new Date().toISOString().slice(0, 10);
  try {
    const { data } = await adminClient
      .from('cricket_api_metrics')
      .select('upstream_hits, cache_hits, stale_serves, error_count')
      .eq('metric_date', today)
      .maybeSingle();

    const row = {
      metric_date: today,
      upstream_hits: Number(data?.upstream_hits || 0) + delta.upstream_hits,
      cache_hits: Number(data?.cache_hits || 0) + delta.cache_hits,
      stale_serves: Number(data?.stale_serves || 0) + delta.stale_serves,
      error_count: Number(data?.error_count || 0) + delta.error_count,
      updated_at: new Date().toISOString(),
    };
    await adminClient.from('cricket_api_metrics').upsert(row, { onConflict: 'metric_date' });
  } catch {
    // Re-queue failed increments silently
    pendingMetrics.upstream_hits += delta.upstream_hits;
    pendingMetrics.cache_hits += delta.cache_hits;
    pendingMetrics.stale_serves += delta.stale_serves;
    pendingMetrics.error_count += delta.error_count;
  } finally {
    metricFlushInFlight = false;
  }
}

function isDailyQuotaExceededFast(
  adminClient: SupabaseClient | null,
  limit: number
): boolean {
  const today = new Date().toISOString().slice(0, 10);
  if (cachedQuotaDate !== today) {
    cachedQuotaDate = today;
    cachedDailyUpstreamHits = 0;
    quotaRefreshScheduledAt = 0;
  }

  const now = Date.now();
  if (adminClient && now >= quotaRefreshScheduledAt) {
    quotaRefreshScheduledAt = now + 30_000;
    runBackground(
      (async () => {
        const { data } = await adminClient
          .from('cricket_api_metrics')
          .select('upstream_hits')
          .eq('metric_date', today)
          .maybeSingle();
        if (data?.upstream_hits !== undefined) {
          cachedDailyUpstreamHits = Math.max(cachedDailyUpstreamHits, Number(data.upstream_hits || 0));
        }
      })()
    );
  }

  return cachedDailyUpstreamHits >= limit;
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
  ifNoneMatch?: string | null,
  isLiveFast = false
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
        await new Promise((r) => setTimeout(r, isLiveFast ? 120 : 350));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new UpstreamError(502, 'Upstream cricket feed unavailable');
}

function mapWmoWeather(code: number): { condition: string; iconType: 'sun' | 'cloud-sun' | 'cloud' | 'fog' | 'rain' | 'storm' } {
  if (code === 0) return { condition: 'Clear', iconType: 'sun' };
  if (code === 1 || code === 2) return { condition: 'Partly Cloudy', iconType: 'cloud-sun' };
  if (code === 3) return { condition: 'Overcast', iconType: 'cloud' };
  if (code === 45 || code === 48) return { condition: 'Mist', iconType: 'fog' };
  if ([51, 53, 55, 56, 57].includes(code)) return { condition: 'Drizzle', iconType: 'rain' };
  if ([61, 63, 65, 66, 67, 80, 81, 82].includes(code)) return { condition: 'Rain', iconType: 'rain' };
  if ([71, 73, 75, 77, 85, 86].includes(code)) return { condition: 'Snow', iconType: 'cloud' };
  if ([95, 96, 99].includes(code)) return { condition: 'Thunderstorm', iconType: 'storm' };
  return { condition: 'Clear', iconType: 'cloud-sun' };
}

async function fetchWeatherUpstream(
  params: Record<string, string>
): Promise<{ notModified: false; payload: unknown; etag: null }> {
  const city = (params.city || '').trim();
  const country = (params.country || '').trim();
  if (!city) {
    throw new UpstreamError(400, 'Missing city parameter for weather lookup');
  }

  const geoUrl = new URL('https://geocoding-api.open-meteo.com/v1/search');
  geoUrl.searchParams.set('name', city);
  geoUrl.searchParams.set('count', '5');
  geoUrl.searchParams.set('language', 'en');
  geoUrl.searchParams.set('format', 'json');

  const geoRes = await fetch(geoUrl.toString(), { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  if (!geoRes.ok) {
    throw new UpstreamError(geoRes.status, 'Weather geocoding failed');
  }
  const geoJson = await geoRes.json();
  const results = Array.isArray(geoJson?.results) ? geoJson.results : [];
  if (results.length === 0) {
    return { notModified: false, payload: null, etag: null };
  }

  const countryLower = country.toLowerCase();
  const place =
    (countryLower
      ? results.find((r: Record<string, unknown>) =>
          String(r.country || '').toLowerCase().includes(countryLower)
        )
      : null) || results[0];

  const wxUrl = new URL('https://api.open-meteo.com/v1/forecast');
  wxUrl.searchParams.set('latitude', String(place.latitude));
  wxUrl.searchParams.set('longitude', String(place.longitude));
  wxUrl.searchParams.set('current', 'temperature_2m,cloud_cover,wind_speed_10m,weather_code');
  wxUrl.searchParams.set('timezone', 'auto');

  const wxRes = await fetch(wxUrl.toString(), { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  if (!wxRes.ok) {
    throw new UpstreamError(wxRes.status, 'Weather forecast failed');
  }
  const wxJson = await wxRes.json();
  const cur = wxJson?.current;
  if (!cur) {
    return { notModified: false, payload: null, etag: null };
  }

  const mapped = mapWmoWeather(Number(cur.weather_code ?? 0));
  const locCountry = String(place.country || country || '').trim();
  const locationLabel = locCountry ? `${place.name}, ${locCountry}` : String(place.name || city);

  const now = new Date();
  const updatedLabel = now.toLocaleString('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  return {
    notModified: false,
    etag: null,
    payload: {
      locationLabel,
      tempC: cur.temperature_2m,
      condition: mapped.condition,
      iconType: mapped.iconType,
      cloudsPct: cur.cloud_cover,
      windKmph: cur.wind_speed_10m,
      updatedAtLabel: updatedLabel,
    },
  };
}

async function fetchUpstream(
  endpoint: string,
  params: Record<string, string>,
  token: string,
  ifNoneMatch?: string | null,
  isLiveFast = false
): Promise<{ notModified: true } | { notModified: false; payload: unknown; etag: string | null }> {
  if (endpoint === '/weather') {
    return await fetchWeatherUpstream(params);
  }

  // EntitySport serves /matches/{id}/live primarily under /v2 (Exchange uses /info)
  if (/^\/matches\/\d+\/live$/.test(endpoint)) {
    try {
      return await fetchSingleUpstreamUrl(API_V2_BASE, endpoint, params, token, ifNoneMatch, isLiveFast);
    } catch {
      return await fetchSingleUpstreamUrl(API_BASE, endpoint, params, token, ifNoneMatch, isLiveFast);
    }
  }

  try {
    return await fetchSingleUpstreamUrl(API_BASE, endpoint, params, token, ifNoneMatch, isLiveFast);
  } catch (err) {
    // EntitySport serves Wagon Wheel data under /v2/matches/{id}/wagons on some plans
    if (/^\/matches\/\d+\/wagons$/.test(endpoint) && err instanceof UpstreamError) {
      return await fetchSingleUpstreamUrl(API_V2_BASE, endpoint, params, token, ifNoneMatch, isLiveFast);
    }
    throw err;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  const reqStartedAt = performance.now();
  const corsHeaders = makeCorsHeaders(req);
  const respond = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...corsHeaders,
        'Content-Type': 'application/json',
        'X-Proxy-Time-Ms': String(Math.round(performance.now() - reqStartedAt)),
        ...extraHeaders,
      },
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

  const adminClient = getAdminClient();

  const cfgMap = await getCacheConfig(adminClient);
  const groupCfg = cfgMap[cacheGroup];
  const liveGroup = isLiveCacheGroup(cacheGroup);
  const bypass = Boolean(rawBody.bypassCache) && cacheGroup !== 'completed_matches';

  const makeCacheControl = (ttlSec: number) =>
    liveGroup
      ? 'no-store, no-cache, must-revalidate'
      : `public, max-age=${ttlSec}, stale-while-revalidate=${groupCfg.staleSeconds}`;

  // 1. L1 In-Memory Isolate Cache (0ms DB latency)
  const l1 = l1Cache.get(cacheKey);
  if (!bypass && l1 && now < l1.expiresAt) {
    runBackground(recordMetric(adminClient, 'cache_hits'));
    const maxAge = Math.max(1, Math.floor((l1.expiresAt - now) / 1000));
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
        'Cache-Control': makeCacheControl(maxAge),
      }
    );
  }

  // 2. L2 Shared Persistent Supabase PostgreSQL Cache — ONLY on cold L1 isolate misses
  //    (Avoids adding a blocking Postgres round-trip on every 2s live score refresh)
  let l2StaleCandidate: (L1Entry & { fingerprint?: string }) | null = l1 && now < l1.staleUntil ? l1 : null;
  if (!bypass && !l1 && adminClient) {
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
        const entry: L1Entry & { fingerprint?: string } = {
          payload: dbRow.payload,
          etag: dbRow.etag,
          cachedAt: updatedMs,
          expiresAt: expMs,
          staleUntil: staleMs,
          fingerprint: liveGroup ? computeLiveFingerprint(endpoint, dbRow.payload) : undefined,
        };

        if (now < expMs) {
          l1Cache.set(cacheKey, entry);
          runBackground(recordMetric(adminClient, 'cache_hits'));
          const maxAge = Math.max(1, Math.floor((expMs - now) / 1000));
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
              'Cache-Control': makeCacheControl(maxAge),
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

  // 3. Circuit Breaker or Quota Cap Check -> serve stale cleanly if available (0ms in-memory check)
  const quotaEnvLimit = Number(Deno.env.get('ENTITYSPORT_DAILY_QUOTA_LIMIT') || groupCfg.dailyQuotaLimit);
  if (now < circuitOpenUntil || isDailyQuotaExceededFast(adminClient, quotaEnvLimit)) {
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
        { 'X-Cache': 'STALE-CIRCUIT', 'Cache-Control': liveGroup ? 'no-store' : 'public, max-age=15' }
      );
    }
    return respond(
      { ok: false, error: 'Live cricket data temporarily paused due to API rate/quota protection.' },
      503
    );
  }

  // 4. Singleflight In-Flight Deduplication + Upstream Fetch + Background L2 Write & Realtime Broadcast
  const flightKey = bypass ? `${cacheKey}::bypass` : cacheKey;
  let pending = inFlight.get(flightKey);
  if (!pending) {
    pending = (async () => {
      try {
        const upRes = await fetchUpstream(endpoint, params, token, l2StaleCandidate?.etag, liveGroup);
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
        const prevFp = l1?.fingerprint ?? l2StaleCandidate?.fingerprint ?? '';
        const nextFp = liveGroup ? computeLiveFingerprint(endpoint, payload) : '';
        const entry: L1Entry & { fingerprint?: string } = {
          payload,
          etag,
          cachedAt: ts,
          expiresAt: ts + ttlMs,
          staleUntil: ts + ttlMs + staleMs,
          fingerprint: nextFp,
        };
        l1Cache.set(cacheKey, entry);
        if (endpoint !== '/weather') {
          cachedDailyUpstreamHits += 1;
        }

        if (adminClient) {
          const bgTasks: Promise<unknown>[] = [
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
            ...(endpoint !== '/weather' ? [recordMetric(adminClient, 'upstream_hits')] : []),
          ];
          // Broadcast changed live scores over Supabase Realtime asynchronously (0ms delay to caller)
          if (liveGroup && nextFp && nextFp !== prevFp) {
            bgTasks.push(broadcastRealtimeIfLiveChanged(adminClient, endpoint, params, payload));
          }
          runBackground(Promise.all(bgTasks));
        }

        return { ...entry, source: 'upstream' as const };
      } catch (err) {
        if (err instanceof UpstreamError && err.status === 403) {
          restrictedUntilMap.set(cacheKey, Date.now() + NEGATIVE_403_TTL_MS);
          throw err;
        }
        consecutiveUpstreamFailures += 1;
        if (consecutiveUpstreamFailures >= 4) {
          circuitOpenUntil = Date.now() + 30_000;
        }
        runBackground(recordMetric(adminClient, 'error_count'));

        if (l2StaleCandidate) {
          runBackground(recordMetric(adminClient, 'stale_serves'));
          return { ...l2StaleCandidate, source: 'stale' as const };
        }
        throw err;
      }
    })().finally(() => {
      inFlight.delete(flightKey);
    });

    inFlight.set(flightKey, pending);
  }

  try {
    const result = await pending;
    const isStale = result.source === 'stale';
    const maxAge = isStale ? 5 : Math.max(1, Math.floor((result.expiresAt - Date.now()) / 1000));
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
        'Cache-Control': makeCacheControl(maxAge),
      }
    );
  } catch (err) {
    if (err instanceof UpstreamError) {
      return respond({ ok: false, error: 'Live cricket service error.' }, err.status === 403 ? 403 : 502);
    }
    return respond({ ok: false, error: 'Unable to fetch cricket data right now.' }, 502);
  }
});
