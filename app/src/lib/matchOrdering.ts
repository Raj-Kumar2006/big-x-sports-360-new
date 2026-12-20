export const RECENT_RESULT_WINDOW_SEC = 12 * 60 * 60; // Keep completed match results in front for 12 hours

export function parseMatchTimestampSec(
  unixSec?: number | string | null,
  dateIst?: string | null,
  dateUtc?: string | null
): number {
  const num = Number(unixSec || 0);
  if (Number.isFinite(num) && num > 0) {
    return num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
  }
  const cleanIst = (dateIst || '').trim();
  if (cleanIst) {
    const iso = cleanIst.includes('T') ? cleanIst : cleanIst.replace(' ', 'T');
    const withTz = /([zZ]|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}+05:30`;
    const ms = Date.parse(withTz);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }
  const cleanUtc = (dateUtc || '').trim();
  if (cleanUtc) {
    const iso = cleanUtc.includes('T') ? cleanUtc : cleanUtc.replace(' ', 'T');
    const withTz = /([zZ]|[+-]\d{2}:\d{2})$/.test(iso) ? iso : `${iso}Z`;
    const ms = Date.parse(withTz);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }
  return 0;
}

export function isRecentResultMatch(match: any, nowSec: number): boolean {
  if (match.status !== 2) return false;
  const endSec = Number(match.timestamp_end || 0);
  if (endSec <= 0) return false;
  const ageSec = nowSec - endSec;
  return ageSec >= -3600 && ageSec <= RECENT_RESULT_WINDOW_SEC;
}

export function getFrontSortRank(match: any, nowSec: number): number {
  if (match.is_live || match.status === 3) return 0; // 1st: Live matches
  if (isRecentResultMatch(match, nowSec)) return 1; // 2nd: Recent results (<= 12h)
  if (match.is_upcoming || match.status === 1) return 2; // 3rd: Upcoming matches
  return 3; // 4th: Older results (> 12h) & abandoned
}

export function sortMatchesForFront(list: any[], nowSec = Math.floor(Date.now() / 1000)): any[] {
  return [...list].sort((a, b) => {
    const rankA = getFrontSortRank(a, nowSec);
    const rankB = getFrontSortRank(b, nowSec);
    if (rankA !== rankB) return rankA - rankB;

    if (rankA === 1) {
      return Number(b.timestamp_end || 0) - Number(a.timestamp_end || 0);
    }
    if (rankA === 2) {
      const aStart = Number(a.timestamp_start || 0);
      const bStart = Number(b.timestamp_start || 0);
      if (aStart && bStart) return aStart - bStart;
    }
    if (rankA === 3) {
      return (
        Number(b.timestamp_end || b.timestamp_start || 0) -
        Number(a.timestamp_end || a.timestamp_start || 0)
      );
    }
    return 0;
  });
}
