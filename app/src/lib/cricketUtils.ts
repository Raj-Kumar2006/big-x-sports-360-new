/**
 * Centralized Cricket Utilities & Formatting Standards
 * Single source of truth for:
 * - Legal balls / overs conversion & run rate calculation (Issue 7)
 * - Consistent score formatting including all-out innings (Issue 29)
 * - DLS / revised target display formatting (Issue 6)
 * - Relative time labels with minute/hour/date precision (Issue 31)
 * - BBL season naming consistency (Issue 25)
 * - Safe array normalization for API payloads (Issue 1-2)
 * - Client-side error correlation logging (Issue 3)
 * - Player search relevance ranking (Issue 18)
 */

/**
 * Generate a lightweight correlation ID for structured error logging
 * without leaking stack traces or technical details to visitors.
 */
export function generateCorrelationId(prefix = 'BX'): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  const ts = Date.now().toString(36).toUpperCase();
  return `${prefix}-${ts}-${rand}`;
}

export interface ErrorLogContext {
  area: string;
  endpoint?: string;
  entityId?: string | number;
  error: unknown;
}

export function logClientError(ctx: ErrorLogContext): string {
  const correlationId = generateCorrelationId();
  console.error(`[${correlationId}] ${ctx.area}`, {
    endpoint: ctx.endpoint,
    entityId: ctx.entityId,
    message: ctx.error instanceof Error ? ctx.error.message : String(ctx.error),
    stack: ctx.error instanceof Error ? ctx.error.stack : undefined,
    timestamp: new Date().toISOString(),
  });
  return correlationId;
}

/**
 * Safely extract an array from potentially unpredictable API payloads
 * (null, undefined, object-wrapped `{ items: [] }` / `{ players: [] }` / `{ data: [] }`, etc.).
 */
export function extractSafeArray<T = any>(payload: unknown, keys: string[] = ['items', 'players', 'squads', 'data', 'list']): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    for (const key of keys) {
      if (Array.isArray(obj[key])) return obj[key] as T[];
    }
    // Check if it's a numeric-keyed dictionary of objects (e.g. { "0": {...}, "1": {...} })
    const values = Object.values(obj);
    if (values.length > 0 && values.every((v) => v && typeof v === 'object' && !Array.isArray(v))) {
      return values as T[];
    }
  }
  return [];
}

/**
 * Convert cricket overs notation (e.g. "9.1", "38.3", 19.5) to total legal balls.
 * Never treats overs as base-10 decimal fractions.
 * "9.1" => 9 * 6 + 1 = 55 balls.
 * "38.3" => 38 * 6 + 3 = 231 balls.
 */
export function oversToLegalBalls(overs: number | string | undefined | null): number {
  if (overs === undefined || overs === null || overs === '') return 0;
  const raw = String(overs).trim();
  const match = raw.match(/^(\d+)(?:\.(\d+))?/);
  if (!match) return 0;
  const completedOvers = Number(match[1]) || 0;
  const ballsPart = match[2] ? Number(match[2][0]) || 0 : 0;
  // Clamp invalid ball counts >= 6 into proper overs
  const validBalls = Math.min(Math.max(ballsPart, 0), 5);
  return completedOvers * 6 + validBalls;
}

/**
 * Calculate cricket run rate: (runs * 6) / legalBalls.
 * Returns null when legalBalls === 0 (never returns NaN or Infinity).
 */
export function calculateRunRate(
  runs: number | string | undefined | null,
  oversOrBalls: number | string | undefined | null,
  isBalls = false
): number | null {
  const numRuns = Number(runs);
  if (!Number.isFinite(numRuns) || numRuns < 0) return null;
  const legalBalls = isBalls ? Number(oversOrBalls) : oversToLegalBalls(oversOrBalls);
  if (!Number.isFinite(legalBalls) || legalBalls <= 0) return null;
  return (numRuns * 6) / legalBalls;
}

/**
 * Format a numeric run rate safely to 2 decimal places, or "—" if unavailable.
 */
export function formatRunRate(
  runs: number | string | undefined | null,
  oversOrBalls: number | string | undefined | null,
  isBalls = false
): string {
  const rr = calculateRunRate(runs, oversOrBalls, isBalls);
  if (rr === null || !Number.isFinite(rr)) return '—';
  return rr.toFixed(2);
}

/**
 * Format a stat value safely — shows "—" for null, undefined, empty string, or NaN.
 */
export function formatStatValue(val: unknown): string {
  if (val === undefined || val === null || val === '') return '—';
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return '—';
    return String(val);
  }
  const str = String(val).trim();
  if (!str || str.toLowerCase() === 'nan' || str.toLowerCase() === 'undefined' || str.toLowerCase() === 'null') {
    return '—';
  }
  return str;
}

/**
 * Consistent score format: always "runs/wickets" including all-out innings ("224/10").
 * If a score string is purely numeric (e.g. "224") and looks like a completed all-out innings,
 * normalize it to "224/10".
 */
export function normalizeAllOutScore(scoreStr: string | undefined | null, isAllOut = false): string {
  const raw = String(scoreStr || '').trim();
  if (!raw) return '';
  // If already contains '/', leave as-is (e.g., "224/10", "153/8")
  if (raw.includes('/')) return raw;
  // If purely digits and known all-out
  if (isAllOut && /^\d+$/.test(raw)) {
    return `${raw}/10`;
  }
  return raw;
}

/**
 * Format revised / DLS target label from explicit API fields only.
 * Never assumes DLS solely because the target differs from first innings + 1.
 */
export interface DlsTargetInfo {
  target?: number | string | null;
  revisedOvers?: number | string | null;
  dls?: boolean | number | string | null;
  method?: string | null;
  statusNote?: string | null;
  resultText?: string | null;
}

export function formatTargetLabel(info: DlsTargetInfo): string {
  const targetNum = Number(info.target);
  if (!Number.isFinite(targetNum) || targetNum <= 0) return '';

  const textContext = `${info.method || ''} ${info.statusNote || ''} ${info.resultText || ''}`;
  const isDlsExplicit =
    info.dls === true ||
    info.dls === 1 ||
    String(info.dls || '').toLowerCase() === 'true' ||
    String(info.dls || '').toLowerCase() === '1' ||
    /\b(dls|d\/l|duckworth[- ]lewis)\b/i.test(textContext);

  const oversNum = Number(info.revisedOvers);
  const hasOvers = Number.isFinite(oversNum) && oversNum > 0;

  if (isDlsExplicit && hasOvers) {
    return `Target ${targetNum} from ${oversNum} overs (DLS)`;
  }
  if (isDlsExplicit) {
    return `Target ${targetNum} (DLS)`;
  }
  if (hasOvers) {
    return `Revised target ${targetNum} from ${oversNum} overs`;
  }
  if (/\brevised target\b/i.test(textContext)) {
    return `Revised target ${targetNum}`;
  }
  return `Target ${targetNum}`;
}

/**
 * Standardize BBL season naming across UI, cards, metadata, and links (Issue 25).
 * Converts inconsistent "BBL 2026" / "BBL 2027" / "Big Bash League 2026" to "BBL 2026–27".
 */
export function normalizeBblSeasonLabel(text: string | undefined | null): string {
  if (!text) return '';
  return String(text)
    .replace(/\bBBL\s*2026\s*(?!–|-)\s*(?!27\b)/gi, 'BBL 2026–27 ')
    .replace(/\bBBL\s*2027\b/gi, 'BBL 2026–27')
    .replace(/\bBBL\s*2026-27\b/gi, 'BBL 2026–27')
    .replace(/\bBig Bash League\s*2026\s*(?!–|-)(?!27\b)/gi, 'Big Bash League 2026–27 ')
    .replace(/\bBig Bash League\s*2027\b/gi, 'Big Bash League 2026–27')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Accurate relative publication time label (Issue 31):
 * - < 1 min: "Just now"
 * - 1..59 min: "Xm ago"
 * - 1..23 hr: "Xh ago"
 * - 1 day: "Yesterday"
 * - 2..6 days: "Xd ago"
 * - >= 7 days: formatted date (e.g. "Dec 9, 2026")
 */
export function formatAccurateRelativeTime(dateStr?: string | null, nowMs = Date.now()): string {
  if (!dateStr) return 'Recent';
  const parsed = new Date(dateStr);
  if (Number.isNaN(parsed.getTime())) return 'Recent';

  const diffMs = nowMs - parsed.getTime();
  if (diffMs < 0) {
    return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }

  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;

  const diffHrs = Math.floor(diffMins / 60);
  if (diffHrs < 24) return `${diffHrs}h ago`;

  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;

  return parsed.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: parsed.getFullYear() !== new Date(nowMs).getFullYear() ? 'numeric' : undefined,
  });
}

/**
 * Server-controlled feature flag for Match Odds (Issue 19).
 * OFF by default to prevent compliance/policy risk.
 * Only turns ON when explicitly enabled via VITE_ENABLE_MATCH_ODDS="true".
 */
export const IS_MATCH_ODDS_ENABLED: boolean =
  import.meta.env.VITE_ENABLE_MATCH_ODDS === 'true';

/**
 * Major / well-known cricketers priority list for tie-breaking search results (Issue 18)
 */
const FAMOUS_PLAYER_PRIORITY = new Set([
  'virat kohli',
  'rohit sharma',
  'jasprit bumrah',
  'ms dhoni',
  'mahendra singh dhoni',
  'sachin tendulkar',
  'shubman gill',
  'rishabh pant',
  'hardik pandya',
  'suryakumar yadav',
  'ravindra jadeja',
  'kl rahul',
  'smriti mandhana',
  'harmanpreet kaur',
  'shafali verma',
  'pat cummins',
  'steve smith',
  'mitchell starc',
  'travis head',
  'glenn maxwell',
  'david warner',
  'joe root',
  'ben stokes',
  'jos buttler',
  'kane williamson',
  'trent boult',
  'babar azam',
  'shaheen afridi',
  'rashid khan',
  'kagiso rabada',
  'quinton de kock',
]);

/**
 * Sort player search results with clear relevance ranking (Issue 18):
 * 1. Exact full name match
 * 2. Full name starts with query
 * 3. Surname / last word exact match or starts with query
 * 4. Well-known / international players
 * 5. Players with nationality/role metadata completeness
 * 6. Alphabetical tie-breaker
 */
export function sortPlayersByRelevance<T extends { title?: string; short_name?: string; nationality?: string; country?: string; playing_role?: string; pid?: string | number }>(
  players: T[],
  rawQuery: string
): T[] {
  const q = rawQuery.trim().toLowerCase();
  if (!q) {
    return [...players].sort((a, b) => {
      const aName = (a.title || a.short_name || '').toLowerCase();
      const bName = (b.title || b.short_name || '').toLowerCase();
      const aFam = FAMOUS_PLAYER_PRIORITY.has(aName) ? 0 : 1;
      const bFam = FAMOUS_PLAYER_PRIORITY.has(bName) ? 0 : 1;
      if (aFam !== bFam) return aFam - bFam;
      const aComplete = (a.nationality || a.country ? 1 : 0) + (a.playing_role ? 1 : 0);
      const bComplete = (b.nationality || b.country ? 1 : 0) + (b.playing_role ? 1 : 0);
      if (aComplete !== bComplete) return bComplete - aComplete;
      return aName.localeCompare(bName);
    });
  }

  const score = (p: T): number => {
    const name = (p.title || p.short_name || '').trim().toLowerCase();
    const parts = name.split(/\s+/);
    const lastName = parts[parts.length - 1] || '';
    const isFamous = FAMOUS_PLAYER_PRIORITY.has(name);

    let s = 0;
    if (name === q) s += 1000;
    else if (name.startsWith(q)) s += 600;
    else if (lastName === q) s += 500;
    else if (lastName.startsWith(q)) s += 400;
    else if (parts.some((pt) => pt === q)) s += 350;
    else if (name.includes(q)) s += 200;

    if (isFamous) s += 300;
    if (p.nationality || p.country) s += 20;
    if (p.playing_role) s += 10;
    return s;
  };

  return [...players].sort((a, b) => {
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    const aName = (a.title || a.short_name || '').toLowerCase();
    const bName = (b.title || b.short_name || '').toLowerCase();
    return aName.localeCompare(bName);
  });
}

/**
 * Clean, neutral fallback initials for player avatars across the entire site (Issue 20).
 */
export function getPlayerInitials(name?: string | null): string {
  const clean = String(name || '').trim();
  if (!clean) return 'P';
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return `${parts[0].charAt(0)}${parts[parts.length - 1].charAt(0)}`.toUpperCase();
}
