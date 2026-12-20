// EntitySport Cricket API Client (Proxied via Shared-Cache `cricket-proxy` Supabase Edge Function)
// Private API credentials live strictly server-side in Supabase Edge Function secrets.

import { supabase } from '../lib/supabase';
import type {
  FullMatchData,
  SquadPlayer,
  FallOfWicket,
  PlayerCareerData,
  PlayerProfileResponse,
  PlayerSearchResponse,
  Competition,
  CompetitionSquadsResponse,
  CompetitionStatsResponse,
  MatchStatisticsResponse,
  MatchInningsCommentaryResponse,
  MatchBallEventResponse,
  MatchWagonWheelResponse,
  MatchOddsResponse,
  SettledOddsResponse,
  TeamDetails,
  TeamsListResponse,
  ICCRankingsResponse,
} from '../types';

interface ProxyCacheEntry<T> {
  data: T;
  expiry: number;
  cachedAt: number;
  isStale?: boolean;
}

interface ProxyEnvelope<T> {
  ok: boolean;
  data?: T;
  cachedAt?: number;
  expiresAt?: number;
  isStale?: boolean;
  error?: string;
}

// Multi-layer client cache: in-memory + persistent localStorage + cross-tab BroadcastChannel + stale fallback
const cache = new Map<string, ProxyCacheEntry<any>>();
const staleCache = new Map<string, { data: any; cachedAt: number }>();
const inFlight = new Map<string, Promise<any>>();
const restrictedCache = new Map<string, number>();

let clientCircuitOpenUntil = 0;
let clientConsecutiveErrors = 0;
let lastSuccessfulSyncAt = 0;
let lastSyncWasStale = false;

const PERSIST_CACHE_PREFIX = 'bx_es_v3_';
const RESTRICTED_TTL_MS = 30 * 60 * 1000; // 30 minutes negative cache for 403/restricted APIs

const broadcastChannel =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('bx_es_cache_sync') : null;

if (broadcastChannel) {
  broadcastChannel.onmessage = (evt) => {
    const msg = evt?.data;
    if (msg?.key && msg?.entry?.data !== undefined && msg?.entry?.expiry > Date.now()) {
      cache.set(msg.key, msg.entry);
      staleCache.set(msg.key, { data: msg.entry.data, cachedAt: msg.entry.cachedAt || Date.now() });
    }
  };
}

export function getLastSyncStatus(): { lastUpdatedAt: number; isStale: boolean } {
  return { lastUpdatedAt: lastSuccessfulSyncAt, isStale: lastSyncWasStale };
}

function buildPersistKey(endpoint: string, params: Record<string, string>): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return `${PERSIST_CACHE_PREFIX}${endpoint}${sorted ? `?${sorted}` : ''}`;
}

function readPersistentCache<T>(storageKey: string): ProxyCacheEntry<T> | null {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.data !== undefined && typeof parsed.expiry === 'number') {
      return parsed as ProxyCacheEntry<T>;
    }
  } catch {
    // Ignore localStorage parse errors
  }
  return null;
}

const lastPersistedWriteAt = new Map<string, number>();

function writePersistentCache<T>(
  storageKey: string,
  data: T,
  ttlMs: number,
  cachedAt: number,
  isStale = false
): void {
  const effectiveTtl = ttlMs > 0 ? ttlMs : 0;
  const entry: ProxyCacheEntry<T> = {
    data,
    expiry: Date.now() + effectiveTtl,
    cachedAt,
    isStale,
  };
  if (effectiveTtl > 0) {
    cache.set(storageKey, entry);
  }
  staleCache.set(storageKey, { data, cachedAt });

  try {
    broadcastChannel?.postMessage({ key: storageKey, entry });
  } catch {
    // Ignore channel errors
  }

  // Throttle localStorage JSON serialization on fast live feeds (<= 5s TTL) so UI thread stays < 5ms
  const now = Date.now();
  const prevPersist = lastPersistedWriteAt.get(storageKey) || 0;
  if (effectiveTtl <= 5_000 && now - prevPersist < 30_000) {
    return;
  }
  lastPersistedWriteAt.set(storageKey, now);

  const persistTask = () => {
    try {
      const serialized = JSON.stringify(entry);
      if (serialized.length < 350_000) {
        localStorage.setItem(storageKey, serialized);
      }
    } catch {
      // Ignore localStorage quota exceeded cleanly
    }
  };

  if (effectiveTtl <= 5_000 && typeof setTimeout !== 'undefined') {
    setTimeout(persistTask, 0);
  } else {
    persistTask();
  }
}

export function invalidateLiveMatchCache(matchId: number | string): void {
  cache.delete(buildPersistKey(`/matches/${matchId}/info`, {}));
  cache.delete(buildPersistKey(`/matches/${matchId}/live`, {}));
  cache.delete(buildPersistKey(`/matches/${matchId}/ballevent`, {}));
}

class EntitySportHttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

async function invokeCricketProxy<T>(
  endpoint: string,
  params: Record<string, string>,
  bypassCache: boolean
): Promise<ProxyEnvelope<T>> {
  const { data, error } = await supabase.functions.invoke<ProxyEnvelope<T>>('cricket-proxy', {
    body: { endpoint, params, bypassCache },
  });

  if (error) {
    const ctx = (error as { context?: Response }).context;
    const status = ctx?.status || 502;
    let message = error.message || 'Cricket service error';
    if (ctx && typeof ctx.json === 'function') {
      try {
        const parsed = await ctx.clone().json();
        if (parsed?.error) message = String(parsed.error);
      } catch {
        // Ignore parse error
      }
    }
    throw new EntitySportHttpError(status, message);
  }

  if (!data || !data.ok || data.data === undefined) {
    throw new EntitySportHttpError(502, data?.error || 'Invalid response from cricket proxy');
  }

  return data;
}

async function fetchFromEntitySport<T>(
  endpoint: string,
  params: Record<string, string> = {},
  cacheTtlMs: number = 30000,
  resolveDynamicTtl?: (result: T) => number
): Promise<T> {
  const storageKey = buildPersistKey(endpoint, params);

  // Skip restricted (403) endpoints cleanly without burning repeat hits
  const restrictedUntil = restrictedCache.get(storageKey);
  if (restrictedUntil && Date.now() < restrictedUntil) {
    throw new EntitySportHttpError(403, 'EntitySport API error: 403 Forbidden (cached)');
  }

  if (cacheTtlMs > 0) {
    const mem = cache.get(storageKey);
    if (mem && Date.now() < mem.expiry) {
      lastSuccessfulSyncAt = Math.max(lastSuccessfulSyncAt, mem.cachedAt || Date.now());
      lastSyncWasStale = Boolean(mem.isStale);
      return mem.data as T;
    }

    const persisted = readPersistentCache<T>(storageKey);
    if (persisted) {
      staleCache.set(storageKey, { data: persisted.data, cachedAt: persisted.cachedAt || Date.now() });
      if (Date.now() < persisted.expiry) {
        cache.set(storageKey, persisted);
        lastSuccessfulSyncAt = Math.max(lastSuccessfulSyncAt, persisted.cachedAt || Date.now());
        lastSyncWasStale = Boolean(persisted.isStale);
        return persisted.data;
      }
    }
  }

  // If offline or client circuit breaker open, serve stale snapshot cleanly without network churn
  const isOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  if (isOffline || Date.now() < clientCircuitOpenUntil) {
    const cachedStale = staleCache.get(storageKey);
    if (cachedStale) {
      lastSuccessfulSyncAt = cachedStale.cachedAt;
      lastSyncWasStale = true;
      return cachedStale.data as T;
    }
    if (isOffline) {
      throw new EntitySportHttpError(503, 'Offline: unable to refresh live cricket data.');
    }
  }

  // Deduplicate simultaneous calls for the same endpoint & params (keep bypass isolated from stale flights)
  const bypass = cacheTtlMs <= 0;
  const flightKey = bypass ? `${storageKey}::bypass` : storageKey;
  const pending = inFlight.get(flightKey);
  if (pending) {
    return pending as Promise<T>;
  }

  const requestPromise = (async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const env = await invokeCricketProxy<T>(endpoint, params, bypass);
        const result = env.data as T;
        clientConsecutiveErrors = 0;
        const effectiveTtl = resolveDynamicTtl ? resolveDynamicTtl(result) : cacheTtlMs;
        const syncedAt = env.cachedAt || Date.now();
        const serverRemainingMs =
          typeof env.expiresAt === 'number' && env.expiresAt > Date.now()
            ? env.expiresAt - Date.now()
            : effectiveTtl;
        const boundedTtl =
          effectiveTtl > 0 && effectiveTtl <= 60_000
            ? Math.max(0, Math.min(effectiveTtl, serverRemainingMs))
            : effectiveTtl;
        lastSuccessfulSyncAt = syncedAt;
        lastSyncWasStale = Boolean(env.isStale);
        writePersistentCache(storageKey, result, boundedTtl, syncedAt, Boolean(env.isStale));
        return result;
      } catch (err) {
        lastError = err;
        // Never retry client/plan/rate-limit errors (400-429) — avoids doubling hits
        if (err instanceof EntitySportHttpError && err.statusCode >= 400 && err.statusCode < 500) {
          if (err.statusCode === 403) {
            restrictedCache.set(storageKey, Date.now() + RESTRICTED_TTL_MS);
          }
          break;
        }
        clientConsecutiveErrors += 1;
        if (clientConsecutiveErrors >= 4) {
          clientCircuitOpenUntil = Date.now() + 45_000;
        }
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, cacheTtlMs <= 5_000 ? 100 : 350));
        }
      }
    }

    // Serve last known good response on transient outage instead of blanking UI
    if (staleCache.has(storageKey)) {
      const stale = staleCache.get(storageKey)!;
      lastSuccessfulSyncAt = stale.cachedAt;
      lastSyncWasStale = true;
      return stale.data as T;
    }
    throw lastError;
  })().finally(() => {
    inFlight.delete(flightKey);
  });

  inFlight.set(flightKey, requestPromise);
  return requestPromise;
}

// ============================================================
// API METHODS (Section 9 Aligned Cache Intervals)
// ============================================================

export async function getLiveMatches(bypassCache = false) {
  return fetchFromEntitySport<{ items: any[] }>(
    '/matches',
    {
      status: '3', // live
      per_page: '20',
    },
    bypassCache ? 0 : 900 // <1s client cache aligned with 1s Edge cache
  );
}

export async function getUpcomingMatches() {
  return fetchFromEntitySport<{ items: any[] }>(
    '/matches',
    {
      status: '1', // upcoming
      per_page: '20',
    },
    900_000 // 15m cache for upcoming matches
  );
}

export async function getRecentMatches() {
  return fetchFromEntitySport<{ items: any[] }>(
    '/matches',
    {
      status: '2', // completed
      per_page: '20',
      order: 'desc',
    },
    60_000 // 1m cache so newly finished matches appear in the 12h front window
  );
}

let allMatchesInFlight: Promise<{ items: any[] }> | null = null;
let lastAllMatches: { items: any[] } | null = null;

export async function getAllMatches() {
  if (allMatchesInFlight) {
    return allMatchesInFlight;
  }

  allMatchesInFlight = (async () => {
    // Concurrently fetch live, upcoming, and recent completed matches
    const [liveRes, upcomingRes, recentRes] = await Promise.allSettled([
      getLiveMatches(),
      getUpcomingMatches(),
      getRecentMatches(),
    ]);

    const liveItems = liveRes.status === 'fulfilled' ? liveRes.value?.items || [] : [];
    const upcomingItems = upcomingRes.status === 'fulfilled' ? upcomingRes.value?.items || [] : [];
    const recentItems = recentRes.status === 'fulfilled' ? recentRes.value?.items || [] : [];

    // Combine with LIVE first, then Upcoming fixtures, then Recent completed
    const combined = [...liveItems, ...upcomingItems, ...recentItems];

    // De-duplicate by match_id
    const uniqueItems: any[] = [];
    const seenIds = new Set<number>();
    for (const m of combined) {
      if (m && m.match_id && !seenIds.has(m.match_id)) {
        seenIds.add(m.match_id);
        uniqueItems.push(m);
      }
    }

    if (uniqueItems.length > 0) {
      const result = { items: uniqueItems };
      lastAllMatches = result;
      return result;
    }

    return lastAllMatches || { items: [] };
  })().finally(() => {
    allMatchesInFlight = null;
  });

  return allMatchesInFlight;
}

/**
 * Fetches all match details, scorecard, playing XI, and live ball-by-ball commentary in one call.
 * Handles calculation of Did Not Bat, Fall of Wickets normalization, and live updates.
 */
export async function getFullMatchData(matchId: number, bypassCache: boolean = false): Promise<FullMatchData> {
  // Query EntitySport Cricket Exchange /matches/${matchId}/info
  let data: any = null;
  try {
    data = await fetchFromEntitySport<any>(
      `/matches/${matchId}/info`,
      {},
      bypassCache ? 0 : 900,
      (res) => {
        const status = Number(res?.match_info?.status ?? res?.status);
        // Completed/cancelled match info won't change — cache for 24h
        if (status === 2 || status === 4) return 86_400_000;
        // Upcoming match — cache 15 minutes
        if (status === 1) return 900_000;
        return 900;
      }
    );
  } catch {
    // Fallback to scorecard and live endpoints if info fails
    const [scRes, liveRes] = await Promise.allSettled([
      fetchFromEntitySport<any>(`/matches/${matchId}/scorecard`, {}, bypassCache ? 0 : 900),
      fetchFromEntitySport<any>(`/matches/${matchId}/live`, {}, bypassCache ? 0 : 900),
    ]);
    const sc = scRes.status === 'fulfilled' ? scRes.value : null;
    const lv = liveRes.status === 'fulfilled' ? liveRes.value : null;
    if (sc || lv) {
      data = {
        match_info: sc || lv,
        scorecard: sc ? { innings: sc.innings || [] } : { innings: [] },
        live: lv,
        man_of_the_match: sc?.man_of_the_match || null,
        players: sc?.players || lv?.players || [],
      };
    }
  }

  if (!data) {
    throw new Error('Match details not found or currently unavailable from API.');
  }

  return normalizeFullMatchPayload(data);
}

export async function getMatchLiveSnapshot(matchId: number | string, bypassCache = false): Promise<any> {
  return fetchFromEntitySport<any>(
    `/matches/${matchId}/live`,
    {},
    bypassCache ? 0 : 900
  );
}

export function normalizeFullMatchPayload(data: any): FullMatchData {

  const matchInfo = data.match_info || data;
  const scorecard = data.scorecard ? { innings: data.scorecard.innings || [] } : { innings: [] };
  const live = data.live || null;
  const man_of_the_match = data.man_of_the_match || null;

  // Extract squads and playing 11
  const p11 = data['match-playing11'];
  let playing11 = {
    teama: { squads: [] as SquadPlayer[] },
    teamb: { squads: [] as SquadPlayer[] },
  };

  if (p11?.teama?.squads || p11?.teamb?.squads) {
    playing11 = {
      teama: {
        squads: (p11.teama?.squads || []).map((p: any) => ({
          player_id: p.player_id || p.pid,
          name: p.name || p.short_name,
          role: (p.role || 'all').toLowerCase(),
          role_str: p.role_str || (p.role ? `(${p.role.toUpperCase()})` : ''),
          playing11: String(p.playing11) === 'true',
          is_captain: p.role_str?.includes('C') || false,
          is_keeper: p.role_str?.includes('WK') || false,
        })),
      },
      teamb: {
        squads: (p11.teamb?.squads || []).map((p: any) => ({
          player_id: p.player_id || p.pid,
          name: p.name || p.short_name,
          role: (p.role || 'all').toLowerCase(),
          role_str: p.role_str || (p.role ? `(${p.role.toUpperCase()})` : ''),
          playing11: String(p.playing11) === 'true',
          is_captain: p.role_str?.includes('C') || false,
          is_keeper: p.role_str?.includes('WK') || false,
        })),
      },
    };
  } else if (data.players && Array.isArray(data.players)) {
    const teamaSquads: SquadPlayer[] = [];
    const teambSquads: SquadPlayer[] = [];
    const teamaName = (matchInfo.teama?.name || '').toLowerCase();
    const teambName = (matchInfo.teamb?.name || '').toLowerCase();
    const teamaShort = (matchInfo.teama?.short_name || '').toLowerCase();
    const teambShort = (matchInfo.teamb?.short_name || '').toLowerCase();

    data.players.forEach((p: any) => {
      const squadItem: SquadPlayer = {
        player_id: p.pid || p.player_id,
        name: p.title || p.name || p.short_name,
        role: (p.playing_role || p.role || 'all').toLowerCase(),
        role_str: p.role_str || (p.playing_role ? `(${p.playing_role.toUpperCase()})` : ''),
        playing11: true,
      };

      const pNat = (p.nationality || '').toLowerCase();
      const pCountry = (p.country || '').toLowerCase();

      if ((pNat && teamaName.includes(pNat)) || (pCountry && teamaShort === pCountry)) {
        teamaSquads.push(squadItem);
      } else if ((pNat && teambName.includes(pNat)) || (pCountry && teambShort === pCountry)) {
        teambSquads.push(squadItem);
      } else if (teamaSquads.length < 11) {
        teamaSquads.push(squadItem);
      } else {
        teambSquads.push(squadItem);
      }
    });

    playing11 = {
      teama: { squads: teamaSquads },
      teamb: { squads: teambSquads },
    };
  }

  // Normalize fall of wickets & did not bat in each inning
  if (scorecard.innings && scorecard.innings.length > 0) {
    scorecard.innings = scorecard.innings.map((inn: any) => {
      const normalizedFows: FallOfWicket[] = (inn.fows || []).map((f: any, idx: number) => ({
        name: f.name || 'Wicket',
        batsman_id: f.batsman_id || 0,
        balls: f.balls || 0,
        wkt_nbr: f.wkt_nbr || f.number || idx + 1,
        number: f.number || f.wkt_nbr || idx + 1,
        score: f.score ?? f.score_at_dismissal ?? 0,
        score_at_dismissal: f.score_at_dismissal ?? f.score ?? 0,
        overs: f.overs ?? f.overs_at_dismissal ?? '0.0',
        overs_at_dismissal: f.overs_at_dismissal ?? f.overs ?? '0.0',
        dismissal: f.dismissal || f.how_out || 'dismissed',
        how_out: f.how_out || f.dismissal || '',
        runs: f.runs ?? 0,
      }));

      return {
        ...inn,
        fows: normalizedFows,
        did_not_bat: inn.did_not_bat || [],
      };
    });
  }

  return {
    match: matchInfo,
    scorecard,
    playing11,
    live,
    man_of_the_match,
  };
}

export interface LiveMatchSummaryPatch {
  match_id: number;
  status: number;
  status_note: string;
  equation: string;
  teama_scores_full: string;
  teamb_scores_full: string;
  updatedAt: number;
}

const liveSummaryStore = new Map<number, LiveMatchSummaryPatch>();
const LIVE_SUMMARY_EVENT = 'bigx_live_match_summary';

export function publishLiveMatchSummary(full: FullMatchData): void {
  const m = full?.match;
  const matchId = Number(m?.match_id);
  if (!matchId || typeof window === 'undefined') return;
  const patch: LiveMatchSummaryPatch = {
    match_id: matchId,
    status: Number(m.status || 0),
    status_note: m.status_note || '',
    equation: m.equation || '',
    teama_scores_full: m.teama?.scores_full || m.teama?.scores || '',
    teamb_scores_full: m.teamb?.scores_full || m.teamb?.scores || '',
    updatedAt: Date.now(),
  };
  liveSummaryStore.set(matchId, patch);
  window.dispatchEvent(new CustomEvent<LiveMatchSummaryPatch>(LIVE_SUMMARY_EVENT, { detail: patch }));
}

export function getStoredLiveMatchSummary(matchId: number): LiveMatchSummaryPatch | undefined {
  return liveSummaryStore.get(matchId);
}

export function subscribeToLiveMatchSummary(
  handler: (patch: LiveMatchSummaryPatch) => void
): () => void {
  if (typeof window === 'undefined') return () => {};
  const listener = (evt: Event) => {
    const custom = evt as CustomEvent<LiveMatchSummaryPatch>;
    if (custom?.detail?.match_id) handler(custom.detail);
  };
  window.addEventListener(LIVE_SUMMARY_EVENT, listener);
  return () => window.removeEventListener(LIVE_SUMMARY_EVENT, listener);
}

/**
 * Parse EntitySport `scores_full` into compact broadcast parts:
 * e.g. "379/10 (112.5 ov) & *185/4 (63 ov)" -> { previous: "379 &", score: "185/4", overs: "63 ov" }
 */
export function formatCompactScoreParts(scoreStr?: string | null): {
  previous: string;
  score: string;
  overs: string;
} {
  if (!scoreStr) return { previous: '', score: '', overs: '' };
  const segments = scoreStr
    .split('&')
    .map((s) => s.trim())
    .filter(Boolean);
  if (segments.length === 0) return { previous: '', score: '', overs: '' };

  const parseSegment = (seg: string) => {
    const m = seg.match(/^(.*?)\s*\(([^)]+)\)$/);
    const cleanScore = (m ? m[1] : seg).trim().replace(/^\*/, '').replace(/\/10\b/g, '');
    const rawOv = m ? m[2].trim() : '';
    let cleanOv = /\d/.test(rawOv) ? rawOv : '';
    if (cleanOv && !/\bov\b/i.test(cleanOv)) {
      cleanOv = `${cleanOv} ov`;
    }
    return { score: cleanScore, overs: cleanOv };
  };

  const parsed = segments.map(parseSegment);
  const latest = parsed[parsed.length - 1];
  // EntitySport sets "*0/0 ( ov)" before an innings faces its first ball (e.g. Innings Break)
  if (parsed.length === 1 && latest.score === '0/0' && !latest.overs) {
    return { previous: '', score: '', overs: '' };
  }
  const previous =
    parsed.length > 1
      ? `${parsed.slice(0, -1).map((p) => p.score).join(' & ')} &`
      : '';

  return {
    previous,
    score: latest.score,
    overs: latest.overs,
  };
}

export async function getMatchDetails(matchId: number) {
  const full = await getFullMatchData(matchId);
  return full.match;
}

export async function getMatchScorecard(matchId: number) {
  const full = await getFullMatchData(matchId);
  return full.scorecard;
}

export async function getCompetitions(
  status?: 'live' | 'fixture' | 'result',
  page = 1,
  perPage = 30
) {
  const params: Record<string, string> = {
    per_page: String(perPage),
    paged: String(page),
  };
  if (status) params.status = status;

  return fetchFromEntitySport<{ items: Competition[]; total_items?: number; total_pages?: number }>(
    '/competitions',
    params,
    21_600_000 // 6h cache
  );
}

export async function getCompetitionInfo(cid: number | string) {
  return fetchFromEntitySport<Competition>(`/competitions/${cid}/info`, {}, 21_600_000);
}

export async function getCompetitionMatches(
  cid: number | string,
  page = 1,
  perPage = 50
) {
  return fetchFromEntitySport<{ items: any[]; total_items?: number; total_pages?: number }>(
    `/competitions/${cid}/matches`,
    { per_page: String(perPage), paged: String(page) },
    300_000 // 5m cache
  );
}

export async function getCompetitionSquads(cid: number | string) {
  return fetchFromEntitySport<CompetitionSquadsResponse>(
    `/competitions/${cid}/squads`,
    {},
    21_600_000 // 6h cache
  );
}

export async function getCompetitionStats(
  cid: number | string,
  statType?: string,
  format?: string,
  page = 1,
  perPage = 25
) {
  const endpoint = statType
    ? `/competitions/${cid}/stats/${encodeURIComponent(statType)}`
    : `/competitions/${cid}/stats`;
  const params: Record<string, string> = {
    per_page: String(perPage),
    paged: String(page),
  };
  if (format) params.format = format;

  return fetchFromEntitySport<CompetitionStatsResponse>(endpoint, params, 300_000);
}

export function getMatchStatusLabel(status: number): string {
  switch (status) {
    case 1:
      return 'Upcoming';
    case 2:
      return 'Completed';
    case 3:
      return 'Live';
    case 4:
      return 'Cancelled';
    default:
      return 'Scheduled';
  }
}

export function getMatchStatusColor(status: number): string {
  switch (status) {
    case 1:
      return 'text-emerald-700 bg-emerald-50 border border-emerald-200';
    case 2:
      return 'text-gray-700 bg-gray-100 border border-gray-200';
    case 3:
      return 'text-red-700 bg-red-50 border border-red-200';
    case 4:
      return 'text-amber-700 bg-amber-50 border border-amber-200';
    default:
      return 'text-gray-700 bg-gray-100 border border-gray-200';
  }
}

export function formatMatchDate(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const isoStr = dateStr.includes('T') ? dateStr : dateStr.replace(' ', 'T') + (dateStr.endsWith('Z') ? '' : 'Z');
    const date = new Date(isoStr);
    if (!isNaN(date.getTime())) {
      return date.toLocaleDateString('en-US', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    }
    return dateStr;
  } catch {
    return dateStr;
  }
}

export function formatMatchTime(dateStr: string): string {
  if (!dateStr) return '';
  try {
    const isoStr = dateStr.includes('T') ? dateStr : dateStr.replace(' ', 'T') + (dateStr.endsWith('Z') ? '' : 'Z');
    const date = new Date(isoStr);
    if (!isNaN(date.getTime())) {
      const timeStr = date.toLocaleTimeString('en-US', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });
      return `${timeStr} IST`;
    }
    return '';
  } catch {
    return '';
  }
}

// ============================================================
// MATCH ADVANCED ENDPOINTS (Wagon Wheel, Stats, Innings Comm, Ball Event)
// ============================================================

export async function getMatchWagonWheel(matchId: number | string): Promise<MatchWagonWheelResponse> {
  try {
    const res = await fetchFromEntitySport<any>(`/matches/${matchId}/wagons`, {}, 300_000);
    let shots: any[] = [];
    if (Array.isArray(res)) {
      shots = res;
    } else if (Array.isArray(res?.wagons)) {
      shots = res.wagons;
    } else if (Array.isArray(res?.items)) {
      shots = res.items;
    } else if (Array.isArray(res?.innings)) {
      shots = res.innings.flatMap((inn: any) =>
        Array.isArray(inn?.wagons) ? inn.wagons : Array.isArray(inn?.shots) ? inn.shots : []
      );
    }
    const normalized = shots.map((s: any, idx: number) => ({
      ...s,
      zone: s?.zone ?? s?.zone_id ?? (idx % 8),
      runs: Number(s?.runs ?? s?.bat_run ?? s?.score ?? 1),
      x: typeof s?.x === 'number' ? s.x : typeof s?.x_axis === 'number' ? s.x_axis : undefined,
      y: typeof s?.y === 'number' ? s.y : typeof s?.y_axis === 'number' ? s.y_axis : undefined,
    }));
    return { available: normalized.length > 0, wagons: normalized, raw: res };
  } catch (err: any) {
    const msg = String(err?.message || '');
    return {
      available: false,
      reason: msg.includes('403')
        ? 'Wagon Wheel feed requires the EntitySport Wagon Wheel API add-on on this token.'
        : 'Wagon Wheel shot map is currently unavailable for this match.',
      wagons: [],
    };
  }
}

export async function getMatchStatistics(matchId: number | string): Promise<MatchStatisticsResponse> {
  return fetchFromEntitySport<MatchStatisticsResponse>(
    `/matches/${matchId}/statistics`,
    {},
    120_000
  );
}

export async function getMatchInningsCommentary(
  matchId: number | string,
  inningNumber: number | string
): Promise<MatchInningsCommentaryResponse> {
  return fetchFromEntitySport<MatchInningsCommentaryResponse>(
    `/matches/${matchId}/innings/${inningNumber}/commentary`,
    {},
    2_000
  );
}

export async function getMatchBallEvent(matchId: number | string): Promise<MatchBallEventResponse> {
  return fetchFromEntitySport<MatchBallEventResponse>(
    `/matches/${matchId}/ballevent`,
    {},
    800 // Sub-second client TTL aligned with 1s server Edge cache
  );
}

// ============================================================
// MATCH ODDS ENDPOINTS (Live Odds, Multi Odds, Settled Odds)
// ============================================================

export async function getMatchOdds(matchId: number | string): Promise<MatchOddsResponse> {
  return fetchFromEntitySport<MatchOddsResponse>(`/matches/${matchId}/odds`, {}, 1_500);
}

export async function getMultipleMatchOdds(
  matchIds: Array<number | string>
): Promise<Record<string, MatchOddsResponse>> {
  const cleanIds = matchIds.map((id) => String(id).trim()).filter(Boolean);
  if (cleanIds.length === 0) return {};

  try {
    const res = await fetchFromEntitySport<Record<string, MatchOddsResponse>>(
      '/matchesmultiodds',
      { match_id: cleanIds.join(',') },
      1_500
    );
    if (res && typeof res === 'object') {
      return res;
    }
  } catch {
    // Fallback skipped when bulk odds fails to conserve hits
  }

  return {};
}

export async function getMatchSettledOdds(matchId: number | string): Promise<SettledOddsResponse> {
  try {
    const res = await fetchFromEntitySport<any>(`/matches/${matchId}/settleodds`, {}, 300_000);
    const items = Array.isArray(res?.session_odds)
      ? res.session_odds
      : Array.isArray(res?.items)
        ? res.items
        : Array.isArray(res)
          ? res
          : [];
    return { available: true, items, raw: res };
  } catch (err: any) {
    const msg = String(err?.message || '');
    return {
      available: false,
      reason: msg.includes('403')
        ? 'Settled Odds history requires the EntitySport Settled Odds API add-on on this token.'
        : 'Settled odds are not yet available for this match.',
      items: [],
    };
  }
}

// ============================================================
// TEAMS APIs (List, Info, Matches, Players)
// ============================================================

export async function getTeamsList(page = 1, perPage = 30, search = ''): Promise<TeamsListResponse> {
  const params: Record<string, string> = {
    paged: String(page),
    per_page: String(perPage),
  };
  if (search.trim()) params.search = search.trim();
  return fetchFromEntitySport<TeamsListResponse>('/teams', params, 604_800_000); // 7d cache
}

export async function getTeamInfo(teamId: number | string): Promise<TeamDetails> {
  return fetchFromEntitySport<TeamDetails>(`/teams/${teamId}`, {}, 604_800_000); // 7d cache
}

export async function getTeamMatches(teamId: number | string, page = 1, perPage = 20) {
  return fetchFromEntitySport<{ items: any[]; total_items: number; total_pages: number }>(
    `/teams/${teamId}/matches`,
    { paged: String(page), per_page: String(perPage) },
    900_000 // 15m cache
  );
}

export async function getTeamPlayers(teamId: number | string, page = 1, perPage = 40) {
  return fetchFromEntitySport<{ items: any[]; total_items: number; total_pages: number }>(
    `/teams/${teamId}/player`,
    { paged: String(page), per_page: String(perPage) },
    604_800_000 // 7d cache
  );
}

// ============================================================
// PLAYER SEARCH, PROFILE & CAREER STATISTICS APIs
// ============================================================

export async function searchPlayers(
  search: string,
  page = 1,
  perPage = 24
): Promise<PlayerSearchResponse> {
  const params: Record<string, string> = {
    paged: String(page),
    per_page: String(perPage),
  };
  if (search.trim()) params.search = search.trim();
  return fetchFromEntitySport<PlayerSearchResponse>('/players', params, 86_400_000); // 24h cache
}

export async function getPlayerProfile(playerId: number | string): Promise<PlayerProfileResponse | null> {
  if (!playerId || Number(playerId) <= 0) return null;
  try {
    const res = await fetchFromEntitySport<PlayerProfileResponse>(`/players/${playerId}`, {}, 86_400_000);
    if (res && res.player) return res;
  } catch (err) {
    console.warn(`Could not load profile for player ${playerId}:`, err);
  }
  return null;
}

export async function getPlayerCareerStats(playerId: number | string, _playerName?: string): Promise<PlayerCareerData | null> {
  // Query proxied /players/{playerId}/stats (24h cache)
  if (playerId && Number(playerId) > 0) {
    try {
      const data = await fetchFromEntitySport<any>(`/players/${playerId}/stats`, {}, 86_400_000);
      if (data && data.player) {
        return {
          player: data.player,
          batting: data.batting || {},
          bowling: data.bowling || {},
        };
      }
    } catch (err) {
      console.warn(`Could not load stats for player ${playerId}:`, err);
    }
  }

  return null;
}

// ============================================================
// ICC CRICKET RANKINGS API (24h Cache)
// ============================================================

export async function getICCRankings(): Promise<ICCRankingsResponse> {
  return fetchFromEntitySport<ICCRankingsResponse>('/iccranks', {}, 86_400_000);
}

// ============================================================
// VENUE WEATHER FORECAST (Cached 15m, Proxied + Direct Fallback)
// ============================================================

export interface VenueWeatherData {
  locationLabel: string;
  tempC: number;
  condition: string;
  iconType: 'sun' | 'cloud-sun' | 'cloud' | 'fog' | 'rain' | 'storm';
  cloudsPct?: number;
  windKmph?: number;
  updatedAtLabel: string;
}

function mapWmoWeatherClient(code: number): {
  condition: string;
  iconType: VenueWeatherData['iconType'];
} {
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

export async function getVenueWeather(
  city?: string,
  country?: string
): Promise<VenueWeatherData | null> {
  const cleanCity = (city || '').trim();
  const cleanCountry = (country || '').trim();
  if (!cleanCity) return null;

  const cacheKey = buildPersistKey('/weather', {
    city: cleanCity.toLowerCase(),
    country: cleanCountry.toLowerCase(),
  });
  const mem = cache.get(cacheKey);
  if (mem && Date.now() < mem.expiry) {
    return mem.data as VenueWeatherData | null;
  }
  const persisted = readPersistentCache<VenueWeatherData | null>(cacheKey);
  if (persisted && Date.now() < persisted.expiry) {
    cache.set(cacheKey, persisted);
    return persisted.data;
  }

  try {
    const proxied = await fetchFromEntitySport<VenueWeatherData | null>(
      '/weather',
      { city: cleanCity, ...(cleanCountry ? { country: cleanCountry } : {}) },
      900_000
    );
    if (proxied && typeof proxied.tempC === 'number') {
      writePersistentCache(cacheKey, proxied, 900_000, Date.now(), false);
      return proxied;
    }
  } catch {
    // Fallback to Open-Meteo direct lookup if proxy route is not yet deployed
  }

  try {
    const geoRes = await fetch(
      `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(cleanCity)}&count=5&language=en&format=json`
    );
    if (!geoRes.ok) return null;
    const geoJson = await geoRes.json();
    const results = Array.isArray(geoJson?.results) ? geoJson.results : [];
    if (results.length === 0) return null;

    const countryLower = cleanCountry.toLowerCase();
    const place =
      (countryLower
        ? results.find((r: any) => String(r?.country || '').toLowerCase().includes(countryLower))
        : null) || results[0];

    const wxRes = await fetch(
      `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,cloud_cover,wind_speed_10m,weather_code&timezone=auto`
    );
    if (!wxRes.ok) return null;
    const wxJson = await wxRes.json();
    const cur = wxJson?.current;
    if (!cur || typeof cur.temperature_2m !== 'number') return null;

    const mapped = mapWmoWeatherClient(Number(cur.weather_code ?? 0));
    const locCountry = String(place.country || cleanCountry || '').trim();
    const locationLabel = locCountry ? `${place.name}, ${locCountry}` : String(place.name || cleanCity);
    const updatedAtLabel = new Date().toLocaleString('en-GB', {
      timeZone: 'Asia/Kolkata',
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    const data: VenueWeatherData = {
      locationLabel,
      tempC: cur.temperature_2m,
      condition: mapped.condition,
      iconType: mapped.iconType,
      cloudsPct: cur.cloud_cover,
      windKmph: cur.wind_speed_10m,
      updatedAtLabel,
    };
    writePersistentCache(cacheKey, data, 900_000, Date.now(), false);
    return data;
  } catch {
    return null;
  }
}
