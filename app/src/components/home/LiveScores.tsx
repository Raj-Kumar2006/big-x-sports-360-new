import { useState, useRef, useEffect, useMemo } from 'react';
import {
  getAllMatches,
  getLiveMatches,
  getFullMatchData,
  getStoredLiveMatchSummary,
  subscribeToLiveMatchSummary,
  getLastSyncStatus,
} from '../../services/cricketApi';
import { subscribeToLiveMatchesStream, subscribeToMatchPushUpdates } from '../../services/liveStreamService';
import MatchScoreCard, {
  formatIndianDateTime,
  buildCompactHeaderParts,
} from '../common/MatchScoreCard';
import CarouselControls, { useHorizontalOverflow } from '../common/CarouselControls';
import { parseMatchTimestampSec, sortMatchesForFront } from '../../lib/matchOrdering';

const POPULAR_TOURNAMENTS: Array<{
  key: string;
  label: string;
  pattern: RegExp;
  exclude?: RegExp;
}> = [
  { key: 'ipl', label: 'IPL', pattern: /\bindian premier league\b|\bipl\b/i },
  { key: 'wpl', label: 'WPL', pattern: /\bwomen'?s premier league\b|\bwpl\b/i },
  { key: 'wbbl', label: 'WBBL', pattern: /\bwomen'?s big bash\b|\bwbbl\b/i },
  { key: 'bbl', label: 'BBL', pattern: /\bbig bash\b|\bbbl\b/i },
  { key: 'psl', label: 'PSL', pattern: /\bpakistan super league\b|\bpsl\b/i },
  { key: 'ilt20', label: 'ILT20', pattern: /\binternational league t20\b|\bilt20\b/i },
  { key: 'sa20', label: 'SA20', pattern: /\bsa20\b/i },
  { key: 'cpl', label: 'CPL', pattern: /\bcaribbean premier league\b|\bcpl\b/i },
  { key: 'mlc', label: 'MLC', pattern: /\bmajor league cricket\b|\bmlc\b/i },
  { key: 'hundred', label: 'The Hundred', pattern: /\bthe hundred\b/i },
  { key: 'bpl', label: 'BPL', pattern: /\bbangladesh premier league\b|\bbpl\b/i },
  { key: 'lpl', label: 'LPL', pattern: /\blanka premier league\b|\blpl\b/i },
  { key: 'smat', label: 'SMAT T20', pattern: /\bsy?ed mushtaq\b|\bsmat\b/i },
  { key: 'vijay_hazare', label: 'Vijay Hazare', pattern: /\bvijay hazare\b/i },
  { key: 'ranji', label: 'Ranji Trophy', pattern: /\branji trophy\b/i },
  { key: 'duleep', label: 'Duleep Trophy', pattern: /\bduleep trophy\b/i },
  { key: 'irani', label: 'Irani Cup', pattern: /\birani cup\b/i },
  {
    key: 'womens_t20_wc',
    label: "Women's T20 WC",
    pattern: /\bwomen'?s t20 world cup\b/i,
    exclude: /\b(qualifier|play[- ]?off|sub[- ]?regional|warm[- ]?up)\b/i,
  },
  {
    key: 't20_wc',
    label: 'T20 World Cup',
    pattern: /\bt20 world cup\b/i,
    exclude: /\b(qualifier|play[- ]?off|sub[- ]?regional|warm[- ]?up|u-?19)\b/i,
  },
  {
    key: 'cwc',
    label: 'Cricket World Cup',
    pattern: /\b(icc )?(cricket )?world cup\b/i,
    exclude: /\b(qualifier|play[- ]?off|sub[- ]?regional|league 2|challenge|division|warm[- ]?up|u-?19|under[- ]?19)\b/i,
  },
  {
    key: 'champions_trophy',
    label: 'Champions Trophy',
    pattern: /\bchampions trophy\b/i,
  },
  {
    key: 'wtc',
    label: 'WTC',
    pattern: /\bworld test championship\b/i,
  },
  {
    key: 'asia_cup',
    label: 'Asia Cup',
    pattern: /\basia cup\b/i,
    exclude: /\b(u-?19|under[- ]?19|emerging|qualifier|sub[- ]?regional)\b/i,
  },
  { key: 'ashes', label: 'The Ashes', pattern: /\bthe ashes\b|\bashes\b/i },
  { key: 'bgt', label: 'BGT', pattern: /\bborder[- ]?gavaskar\b/i },
];

const POPULAR_FULL_MEMBER_TEAMS = new Set([
  'IND',
  'AUS',
  'ENG',
  'SA',
  'RSA',
  'NZ',
  'PAK',
  'SL',
  'WI',
  'BAN',
  'AFG',
  'IRE',
  'ZIM',
]);

const MINOR_MATCH_EXCLUSION =
  /\b(qualifier|play[- ]?off|sub[- ]?regional|league 2|challenge|division|warm[- ]?up|u-?19|under[- ]?19|emerging|academy|xi|tba|super 90|d20|t10|ecs|gelephu)\b/i;

function isPopularNationalTeam(shortName?: string): boolean {
  const code = (shortName || '').trim().toUpperCase();
  if (!code || code === 'TBA' || /-A$|-U\d+$|XI$/i.test(code)) return false;
  const base = code.replace(/[-\s]W$/i, '');
  return POPULAR_FULL_MEMBER_TEAMS.has(base);
}

// Return category ONLY for popular tournaments and full-member international series
function getCategoryForMatch(m: any): { key: string; label: string } | null {
  const comp = (m.competition || '').trim();
  const title = (m.title || '').trim();
  const teama = (m.teama?.short_name || '').trim();
  const teamb = (m.teamb?.short_name || '').trim();
  const combinedText = `${comp} ${title}`;

  for (const t of POPULAR_TOURNAMENTS) {
    if (t.pattern.test(combinedText) && (!t.exclude || !t.exclude.test(combinedText))) {
      return { key: t.key, label: t.label };
    }
  }

  if (MINOR_MATCH_EXCLUSION.test(combinedText)) {
    return null;
  }

  // Popular Tri-Series or Bilateral Tours strictly between Full-Member nations
  if (isPopularNationalTeam(teama) && isPopularNationalTeam(teamb)) {
    if (/tri[- ]?series/i.test(comp)) {
      if (/women/i.test(combinedText) || teama.toUpperCase().endsWith('-W') || teamb.toUpperCase().endsWith('-W')) {
        return { key: 'women_tri', label: "Women's Tri-Series" };
      }
      return { key: 'tri_series', label: 'Tri-Series' };
    }

    if (/tour of|series|test|odi|t20/i.test(`${combinedText} ${m.format_str || ''}`)) {
      const canonicalKey = [teama.toLowerCase(), teamb.toLowerCase()].sort().join('_vs_');
      return { key: canonicalKey, label: `${teama} vs ${teamb}` };
    }
  }

  return null;
}

export default function LiveScores() {
  const [activeTab, setActiveTab] = useState('featured');
  const [matches, setMatches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const [syncInfo, setSyncInfo] = useState<{ lastUpdatedAt: number; isStale: boolean }>({
    lastUpdatedAt: 0,
    isStale: false,
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const knownLiveIdsRef = useRef<number[]>([]);
  const matchesSnapshotRef = useRef<any[]>([]);

  useEffect(() => {
    matchesSnapshotRef.current = matches;
    knownLiveIdsRef.current = matches.filter((m) => m.is_live).map((m) => Number(m.match_id));
  }, [matches]);

  // Periodically advance clock so results automatically move after 12 hours without reload
  useEffect(() => {
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  // Load matches on mount + keep live cards synchronized automatically with zero stale lag
  useEffect(() => {
    let cancelled = false;
    let pushUnsubscribe: (() => void) | null = null;
    let subscribedPushKey = '';

    const mapApiMatches = (items: any[]) => {
      const uniqueItems: any[] = [];
      const seenIds = new Set<number>();
      for (const m of items) {
        if (m.match_id && !seenIds.has(m.match_id)) {
          seenIds.add(m.match_id);
          uniqueItems.push(m);
        }
      }

      const mapped = uniqueItems.map((m: any) => {
        const istTiming = formatIndianDateTime(
          m.date_start_ist,
          m.date_start,
          m.timestamp_start
        );
        const headerParts = buildCompactHeaderParts(m);
        const storedPatch = getStoredLiveMatchSummary(Number(m.match_id));
        const resolvedStatus = storedPatch?.status || Number(m.status);
        const resolvedTeamAScore =
          storedPatch?.teama_scores_full || m.teama?.scores_full || m.teama?.scores || '';
        const resolvedTeamBScore =
          storedPatch?.teamb_scores_full || m.teamb?.scores_full || m.teamb?.scores || '';
        const resolvedNote = storedPatch?.status_note || m.status_note || '';
        const resolvedEq = storedPatch?.equation || m.equation || '';

        return {
          match_id: m.match_id,
          title: m.subtitle
            ? `${m.format_str || 'Match'} • ${m.subtitle}`
            : `${m.format_str || 'ODI'} • ${m.teama?.short_name || 'A'} vs ${m.teamb?.short_name || 'B'}`,
          header_lead: headerParts.lead,
          header_sub: headerParts.sub,
          status: resolvedStatus,
          status_label: resolvedStatus === 3 ? 'LIVE' : '',
          is_live: resolvedStatus === 3,
          is_upcoming: resolvedStatus === 1,
          competition: m.competition?.title || m.subtitle || '',
          format_str: m.format_str || '',
          venue_name: m.venue?.name || '',
          timestamp_start: parseMatchTimestampSec(
            m.timestamp_start,
            m.date_start_ist,
            m.date_start
          ),
          timestamp_end: parseMatchTimestampSec(
            m.timestamp_end,
            m.date_end_ist,
            m.date_end
          ),
          teama: {
            name: m.teama?.name,
            short_name: m.teama?.short_name || m.teama?.name,
            scores_full: resolvedTeamAScore,
            logo_url: m.teama?.logo_url,
          },
          teamb: {
            name: m.teamb?.name,
            short_name: m.teamb?.short_name || m.teamb?.name,
            scores_full: resolvedTeamBScore,
            logo_url: m.teamb?.logo_url,
          },
          result_text: resolvedStatus === 2 ? (resolvedNote || resolvedEq || '') : '',
          status_subtext: resolvedStatus === 3 ? (resolvedNote || 'In Progress') : '',
          upcoming_date: istTiming.relativeDate || istTiming.date,
          upcoming_time: istTiming.time,
          upcoming_full: istTiming.fullIst,
          has_points_table: true,
        };
      });

      return sortMatchesForFront(mapped);
    };

    const isStaleLiveOverwrite = (prevItem: any, nextStatus: number, nextScoreA: string, nextScoreB: string) => {
      // Never revert a completed/abandoned match back to live from a slower poll
      if ((prevItem.status === 2 || prevItem.status === 4) && nextStatus === 3) {
        return true;
      }
      if (prevItem.status === 3 && nextStatus === 3) {
        const parseScore = (s: string) => {
          const runs = s.match(/\b(\d+)\s*(?:\/\s*\d+)?/);
          const ov = s.match(/\((\d+(?:\.\d+)?)/);
          return {
            runs: runs ? Number(runs[1]) : -1,
            overs: ov ? Number(ov[1]) : -1,
          };
        };
        const pA = parseScore(prevItem.teama?.scores_full || '');
        const nA = parseScore(nextScoreA || '');
        const pB = parseScore(prevItem.teamb?.scores_full || '');
        const nB = parseScore(nextScoreB || '');
        if (
          (pA.overs >= 0 && nA.overs >= 0 && nA.overs < pA.overs) ||
          (pB.overs >= 0 && nB.overs >= 0 && nB.overs < pB.overs) ||
          (pA.overs === nA.overs && nA.runs >= 0 && nA.runs < pA.runs) ||
          (pB.overs === nB.overs && nB.runs >= 0 && nB.runs < pB.runs)
        ) {
          return true;
        }
      }
      return false;
    };

    const applyPatchToMatchList = (
      matchId: number,
      status: number,
      teamAScore: string,
      teamBScore: string,
      note: string,
      equation: string,
      endTimestampSec?: number
    ) => {
      setMatches((prev) => {
        let changed = false;
        let statusChanged = false;
        const currentSec = Math.floor(Date.now() / 1000);
        const next = prev.map((item) => {
          if (Number(item.match_id) !== matchId) return item;
          const nextResult = status === 2 ? (note || equation || '') : '';
          const nextSub = status === 3 ? (note || 'In Progress') : '';
          const resolvedA = teamAScore || item.teama?.scores_full || '';
          const resolvedB = teamBScore || item.teamb?.scores_full || '';
          if (isStaleLiveOverwrite(item, status, resolvedA, resolvedB)) {
            return item;
          }
          const incomingEnd = Number(endTimestampSec || 0);
          const nextEndTs =
            status === 2
              ? incomingEnd > 0
                ? incomingEnd
                : item.status === 3
                ? currentSec
                : Number(item.timestamp_end || 0) || currentSec
              : Number(item.timestamp_end || 0);
          if (
            item.status === status &&
            item.teama?.scores_full === resolvedA &&
            item.teamb?.scores_full === resolvedB &&
            item.status_subtext === nextSub &&
            item.result_text === nextResult &&
            Number(item.timestamp_end || 0) === nextEndTs
          ) {
            return item;
          }
          if (item.status !== status) statusChanged = true;
          changed = true;
          return {
            ...item,
            status,
            status_label: status === 3 ? 'LIVE' : '',
            is_live: status === 3,
            is_upcoming: status === 1,
            timestamp_end: nextEndTs,
            teama: { ...item.teama, scores_full: resolvedA },
            teamb: { ...item.teamb, scores_full: resolvedB },
            result_text: nextResult,
            status_subtext: nextSub,
          };
        });
        if (!changed) return prev;
        return statusChanged ? sortMatchesForFront(next, currentSec) : next;
      });
    };

    const ensurePushSubscriptions = (liveList: any[]) => {
      const liveIds = liveList
        .filter((m) => m.is_live && getCategoryForMatch(m))
        .slice(0, 6)
        .map((m) => Number(m.match_id));
      const key = liveIds.join(',');
      if (key === subscribedPushKey) return;
      subscribedPushKey = key;
      if (pushUnsubscribe) {
        pushUnsubscribe();
        pushUnsubscribe = null;
      }
      if (liveIds.length > 0) {
        // Defer secondary per-match push channels briefly so initial paint/hydration is uncontested
        const t = setTimeout(() => {
          if (cancelled) return;
          pushUnsubscribe = subscribeToMatchPushUpdates(liveIds, (id, payload) => {
            if (cancelled) return;
            const info = payload?.match_info || payload;
            const live = payload?.live;
            const status = Number(info?.status || 3);
            const scoreA = info?.teama?.scores_full || info?.teama?.scores || '';
            const scoreB = info?.teamb?.scores_full || info?.teamb?.scores || '';
            const note = info?.status_note || live?.status_note || '';
            const eq = info?.equation || '';
            if (scoreA || scoreB || note || status === 2 || status === 4) {
              applyPatchToMatchList(id, status, scoreA, scoreB, note, eq);
            } else {
              void getFullMatchData(id, true)
                .then((full) => {
                  if (cancelled || !full?.match) return;
                  applyPatchToMatchList(
                    id,
                    Number(full.match.status || 3),
                    full.match.teama?.scores_full || full.match.teama?.scores || '',
                    full.match.teamb?.scores_full || full.match.teamb?.scores || '',
                    full.match.status_note || '',
                    full.match.equation || '',
                    parseMatchTimestampSec(
                      full.match.timestamp_end,
                      full.match.date_end_ist,
                      full.match.date_end
                    )
                  );
                })
                .catch(() => {});
            }
          });
        }, 400);
        pushUnsubscribe = () => clearTimeout(t);
      }
    };

    const mergeLiveItems = (items: any[]) => {
      const prevLiveIds = knownLiveIdsRef.current;
      const liveMapped = mapApiMatches(items);
      const liveById = new Map(liveMapped.map((m) => [Number(m.match_id), m]));

      // Any previously live match no longer in status=3 just completed/ended -> fetch final /info immediately
      const transitionedIds = prevLiveIds.filter((id) => !liveById.has(id));
      if (transitionedIds.length > 0) {
        transitionedIds.slice(0, 3).forEach((id) => {
          void getFullMatchData(id, true)
            .then((full) => {
              if (cancelled || !full?.match) return;
              applyPatchToMatchList(
                id,
                Number(full.match.status || 2),
                full.match.teama?.scores_full || full.match.teama?.scores || '',
                full.match.teamb?.scores_full || full.match.teamb?.scores || '',
                full.match.status_note || '',
                full.match.equation || '',
                parseMatchTimestampSec(
                  full.match.timestamp_end,
                  full.match.date_end_ist,
                  full.match.date_end
                )
              );
            })
            .catch(() => {});
        });
      }

      setMatches((prev) => {
        let changed = false;
        const updated = prev.map((item) => {
          const fresh = liveById.get(Number(item.match_id));
          if (!fresh) return item;
          if (
            isStaleLiveOverwrite(
              item,
              Number(fresh.status),
              fresh.teama?.scores_full || '',
              fresh.teamb?.scores_full || ''
            )
          ) {
            return item;
          }
          if (
            item.status === fresh.status &&
            item.teama?.scores_full === fresh.teama?.scores_full &&
            item.teamb?.scores_full === fresh.teamb?.scores_full &&
            item.status_subtext === fresh.status_subtext &&
            item.result_text === fresh.result_text
          ) {
            return item;
          }
          changed = true;
          return fresh;
        });
        liveMapped.forEach((lm) => {
          if (!updated.some((u) => Number(u.match_id) === Number(lm.match_id))) {
            changed = true;
            updated.unshift(lm);
          }
        });
        if (changed) {
          ensurePushSubscriptions(updated);
          return sortMatchesForFront(updated);
        }
        return prev;
      });
      ensurePushSubscriptions(liveMapped);
      setSyncInfo(getLastSyncStatus());
    };

    // Keep featured live cards directly synchronized with /matches/{id}/info so cards NEVER lag behind MatchDetailPage
    let lastFeaturedInfoSyncAt = 0;
    const syncFeaturedLiveDetails = async (bypassCache = false) => {
      const now = Date.now();
      if (!bypassCache && now - lastFeaturedInfoSyncAt < 2500) return;
      const featuredLive = matchesSnapshotRef.current
        .filter((m) => m.is_live && getCategoryForMatch(m))
        .slice(0, 6);
      if (featuredLive.length === 0) return;
      lastFeaturedInfoSyncAt = now;

      await Promise.allSettled(
        featuredLive.map(async (m) => {
          const id = Number(m.match_id);
          const full = await getFullMatchData(id, bypassCache);
          if (cancelled || !full?.match) return;
          applyPatchToMatchList(
            id,
            Number(full.match.status || 3),
            full.match.teama?.scores_full || full.match.teama?.scores || '',
            full.match.teamb?.scores_full || full.match.teamb?.scores || '',
            full.match.status_note || '',
            full.match.equation || '',
            parseMatchTimestampSec(
              full.match.timestamp_end,
              full.match.date_end_ist,
              full.match.date_end
            )
          );
        })
      );
    };

    let pollTimer: ReturnType<typeof setTimeout> | null = null;
    let pollInFlight = false;

    const resolvePollDelayMs = () => {
      if (knownLiveIdsRef.current.length > 0) return 1500;
      const nowSec = Math.floor(Date.now() / 1000);
      const hasImminentUpcoming = matchesSnapshotRef.current.some(
        (m) => m.is_upcoming && m.timestamp_start > 0 && m.timestamp_start <= nowSec + 120
      );
      return hasImminentUpcoming ? 3000 : 12000;
    };

    const scheduleNextLivePoll = (delayMs?: number) => {
      if (cancelled) return;
      if (pollTimer) clearTimeout(pollTimer);
      pollTimer = setTimeout(() => {
        void refreshLiveOnly(false);
      }, delayMs ?? resolvePollDelayMs());
    };

    let initialDetailsTimer: ReturnType<typeof setTimeout> | null = null;
    const fetchInitialMatches = async () => {
      try {
        const res = await getAllMatches();
        if (cancelled) return;
        const items = res?.items || [];
        if (items.length > 0) {
          const mappedApi = mapApiMatches(items);
          setMatches(mappedApi);
          ensurePushSubscriptions(mappedApi);
          setSyncInfo(getLastSyncStatus());
          // Defer supplementary /info detail fetches slightly so they do not block initial hydration
          initialDetailsTimer = setTimeout(() => {
            if (!cancelled) void syncFeaturedLiveDetails(false);
          }, 1800);
        } else {
          setMatches((prev) => (prev.length > 0 ? prev : []));
        }
      } catch {
        if (!cancelled) {
          setMatches((prev) => (prev.length > 0 ? prev : []));
        }
      } finally {
        if (!cancelled) setLoading(false);
        scheduleNextLivePoll();
      }
    };

    const refreshLiveOnly = async (bypassCache = false) => {
      if (
        cancelled ||
        pollInFlight ||
        (typeof document !== 'undefined' && document.hidden) ||
        (typeof navigator !== 'undefined' && navigator.onLine === false)
      ) {
        setSyncInfo(getLastSyncStatus());
        scheduleNextLivePoll();
        return;
      }
      pollInFlight = true;
      try {
        const [liveRes] = await Promise.allSettled([
          getLiveMatches(bypassCache),
          syncFeaturedLiveDetails(bypassCache),
        ]);
        if (!cancelled && liveRes.status === 'fulfilled' && liveRes.value?.items) {
          mergeLiveItems(liveRes.value.items);
        }
      } catch {
        setSyncInfo(getLastSyncStatus());
      } finally {
        pollInFlight = false;
        scheduleNextLivePoll();
      }
    };

    const unsubscribeRealtime = subscribeToLiveMatchesStream(
      (items) => {
        if (!cancelled) mergeLiveItems(items);
      },
      () => {
        if (!cancelled) void refreshLiveOnly(true);
      }
    );

    const unsubscribeLocalSummary = subscribeToLiveMatchSummary((patch) => {
      if (cancelled) return;
      applyPatchToMatchList(
        patch.match_id,
        patch.status,
        patch.teama_scores_full,
        patch.teamb_scores_full,
        patch.status_note,
        patch.equation
      );
    });

    fetchInitialMatches();
    const onResume = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void refreshLiveOnly(true);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onResume);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onResume);
    }

    return () => {
      cancelled = true;
      if (pollTimer) clearTimeout(pollTimer);
      if (initialDetailsTimer) clearTimeout(initialDetailsTimer);
      if (pushUnsubscribe) pushUnsubscribe();
      unsubscribeRealtime();
      unsubscribeLocalSummary();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onResume);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onResume);
      }
    };
  }, []);

  // Dynamically calculate category tabs based on the active matches list
  const dynamicTabs = useMemo(() => {
    const tabsMap = new Map<string, { key: string; label: string; count: number; hasLive: boolean }>();

    tabsMap.set('featured', {
      key: 'featured',
      label: 'Featured',
      count: matches.length,
      hasLive: matches.some((m) => m.is_live),
    });

    matches.forEach((m) => {
      const cat = getCategoryForMatch(m);
      if (!cat || !cat.key) return;

      if (!tabsMap.has(cat.key)) {
        tabsMap.set(cat.key, {
          key: cat.key,
          label: cat.label,
          count: 0,
          hasLive: false,
        });
      }

      const entry = tabsMap.get(cat.key)!;
      entry.count += 1;
      if (m.is_live) entry.hasLive = true;
    });

    return Array.from(tabsMap.values());
  }, [matches]);

  // Keep active tab valid if categories change
  useEffect(() => {
    if (activeTab !== 'featured' && !dynamicTabs.some((t) => t.key === activeTab)) {
      setActiveTab('featured');
    }
  }, [dynamicTabs, activeTab]);

  const scroll = (dir: 'left' | 'right') => {
    if (!scrollRef.current) return;
    const amount = 300;
    scrollRef.current.scrollBy({
      left: dir === 'left' ? -amount : amount,
      behavior: 'smooth',
    });
  };

  const sortedMatches = useMemo(() => sortMatchesForFront(matches, nowSec), [matches, nowSec]);

  const filteredMatches = useMemo(() => {
    if (activeTab === 'featured') {
      const popularMatches = sortedMatches.filter((m) => Boolean(getCategoryForMatch(m)));
      return popularMatches.length > 0 ? popularMatches : sortedMatches;
    }
    return sortedMatches.filter((m) => {
      const cat = getCategoryForMatch(m);
      return cat?.key === activeTab;
    });
  }, [sortedMatches, activeTab]);

  const hasOverflow = useHorizontalOverflow(
    scrollRef,
    `${activeTab}-${filteredMatches.length}-${loading}`
  );

  return (
    <section id="live-matches" className="pt-4 pb-5 sm:pt-5 sm:pb-6 bg-white select-none">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6">
        {/* Header Tabs Row with Live Dynamic Updating Categories */}
        <div className="flex items-center justify-between border-b border-gray-200/90 pb-2 mb-3.5">
          {/* Left Dynamic Tabs with Red Underline */}
          <div className="flex items-center gap-4 sm:gap-6 overflow-x-auto scrollbar-hide py-0.5 w-full">
            {dynamicTabs.map((tab) => {
              const isActive = activeTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`text-xs sm:text-sm font-bold transition-all relative pb-2 whitespace-nowrap cursor-pointer ${isActive
                    ? 'text-gray-900 font-black after:content-[""] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-red-600'
                    : 'text-gray-500 hover:text-gray-800'
                    }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {syncInfo.isStale && syncInfo.lastUpdatedAt > 0 && (
            <span
              className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-[10.5px] font-semibold text-amber-700 shrink-0 ml-2"
              title="Showing last cached snapshot while refreshing upstream feed"
            >
              Updated{' '}
              {new Date(syncInfo.lastUpdatedAt).toLocaleTimeString('en-IN', {
                timeZone: 'Asia/Kolkata',
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              IST
            </span>
          )}
        </div>

        {/* Carousel Row */}
        <div className="relative group">

          {/* Horizontal Match Cards */}
          {loading ? (
            <div className="flex gap-3 overflow-hidden pb-2 pt-1 select-none">
              {[1, 2, 3, 4].map((i) => (
                <div
                  key={i}
                  className="w-[260px] sm:w-[278px] md:w-[292px] h-[148px] bg-white rounded-md border border-gray-200/90 p-3.5 flex flex-col justify-between shrink-0 shadow-xs animate-pulse"
                >
                  <div className="flex items-center justify-between">
                    <div className="h-3 w-32 bg-gray-200/80 rounded" />
                    <div className="h-4 w-12 bg-gray-200/80 rounded-full" />
                  </div>
                  <div className="space-y-2 my-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-5 h-3.5 rounded-xs bg-gray-200/80" />
                        <div className="h-3.5 w-14 bg-gray-200/80 rounded" />
                      </div>
                      <div className="h-4 w-20 bg-gray-200/80 rounded" />
                    </div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div className="w-5 h-3.5 rounded-xs bg-gray-200/80" />
                        <div className="h-3.5 w-14 bg-gray-200/80 rounded" />
                      </div>
                      <div className="h-4 w-20 bg-gray-200/80 rounded" />
                    </div>
                  </div>
                  <div className="h-3 w-40 bg-gray-100 rounded" />
                </div>
              ))}
            </div>
          ) : filteredMatches.length === 0 ? (
            <div className="py-6 text-center bg-gray-50 rounded-md border border-dashed border-gray-200">
              <p className="text-xs sm:text-sm text-gray-500 font-medium">
                No matches available in this tab right now.
              </p>
            </div>
          ) : (
            <div
              ref={scrollRef}
              className="flex gap-2.5 sm:gap-3 overflow-x-auto pb-2 pt-1 scrollbar-hide snap-x snap-mandatory animate-in fade-in duration-300"
            >
              {filteredMatches.map((match) => (
                <MatchScoreCard
                  key={match.match_id}
                  match={match}
                  className="w-[260px] sm:w-[278px] md:w-[292px] shrink-0 snap-start"
                />
              ))}
            </div>
          )}
        </div>

        {/* Separate Minimal-Radius Carousel Arrows (only when overflowing) & All Fixtures Trigger */}
        <CarouselControls
          hasOverflow={hasOverflow}
          onPrev={() => scroll('left')}
          onNext={() => scroll('right')}
          actionLabel="All Fixtures"
          actionTo="/fixtures"
        />
      </div>
    </section>
  );
}
