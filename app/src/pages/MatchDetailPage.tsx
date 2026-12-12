import { useEffect, useState, useRef, useMemo } from 'react';
import { useParams, Link, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  AlertCircle,
  MapPin,
  Calendar,
  Radio,
  Trophy,
  Coins,
  Activity,
  ExternalLink,
  TrendingUp,
} from 'lucide-react';
import {
  getFullMatchData,
  normalizeFullMatchPayload,
  invalidateLiveMatchCache,
  publishLiveMatchSummary,
  formatCompactScoreParts,
  getMatchInningsCommentary,
  getMatchOdds,
  getMatchStatusLabel,
  formatMatchDate,
} from '../services/cricketApi';
import { subscribeToMatchLiveStream } from '../services/liveStreamService';
import TeamFlag from '../components/common/TeamFlag';
import { HighlightedStatusText } from '../components/common/MatchScoreCard';
import PlayerStatsModal from '../components/common/PlayerStatsModal';
import MatchStatsChartsPanel from '../components/match/MatchStatsChartsPanel';
import LiveEventCelebration, { type LiveCelebrationEvent } from '../components/match/LiveEventCelebration';
import type {
  FullMatchData,
  Innings,
  Batsman,
  Bowler,
  FallOfWicket,
  SquadPlayer,
  CommentaryItem,
  MatchOddsResponse,
} from '../types';

function isOverSummaryEvent(c: CommentaryItem): boolean {
  return (
    c.event === 'overend' ||
    Boolean(c.commentary?.toLowerCase().startsWith('end of over')) ||
    (Number(c.ball) === 0 && !c.event)
  );
}

function isRealDelivery(c: CommentaryItem): boolean {
  if (isOverSummaryEvent(c)) return false;
  return c.event === 'ball' || c.event === 'wicket' || (c.ball !== undefined && Number(c.ball) > 0);
}

function isWicketEvent(c: CommentaryItem): boolean {
  if (isOverSummaryEvent(c)) return false;
  const scoreStr = String((c as any).score ?? '').trim().toLowerCase();
  if (
    c.event === 'wicket' ||
    Boolean(c.noball_dismissal) ||
    Boolean((c as any).wicket_batsman_id) ||
    scoreStr === 'w'
  ) {
    return true;
  }
  // Never match field positions like "mid wicket" or narrative "bowled a yorker";
  // only check explicit outcome clause when structured event fields are absent.
  if (!c.event && Number(c.run || 0) === 0 && !c.four && !c.six) {
    const outcomeClause = ((c.commentary || '').split(',')[1] || '').trim().toLowerCase();
    return /^out\b|^b\s|^c\s|^lbw\b|^st\s|^run out\b|^hit wicket\b/.test(outcomeClause);
  }
  return false;
}

function getDeliveryVisual(c: CommentaryItem) {
  const isWicket = isWicketEvent(c);
  const isSix = !isWicket && (Boolean(c.six) || Number(c.run) === 6);
  const isFour = !isWicket && !isSix && (Boolean(c.four) || Number(c.run) === 4);
  const runValue = c.run !== undefined && c.run !== null ? Number(c.run) : 0;
  const isWide = Number(c.wide_run || 0) > 0;
  const isNoBall = Number(c.noball_run || 0) > 0;
  const isBye = Number(c.bye_run || 0) > 0;
  const isLegBye = Number(c.legbye_run || 0) > 0;
  const isExtra = isWide || isNoBall || isBye || isLegBye;
  const isDot = !isWicket && !isExtra && runValue === 0;

  const badgeLabel = isWicket
    ? 'W'
    : isWide
      ? `${runValue > 1 ? runValue : ''}wd`
      : isNoBall
        ? `${runValue > 1 ? runValue : ''}nb`
        : isLegBye
          ? `${runValue}lb`
          : isBye
            ? `${runValue}b`
            : isDot
              ? '•'
              : runValue;

  const stripClass = isWicket
    ? 'bg-red-600 text-white shadow-xs'
    : isSix
      ? 'bg-violet-600 text-white shadow-xs'
      : isFour
        ? 'bg-emerald-600 text-white shadow-xs'
        : isExtra
          ? 'bg-amber-100 text-amber-800 border border-amber-300/80'
          : isDot
            ? 'bg-white text-gray-500 border border-gray-200'
            : 'bg-slate-900 text-white';

  const feedClass = isWicket
    ? 'bg-red-600 text-white shadow-xs ring-4 ring-red-100'
    : isSix
      ? 'bg-purple-600 text-white shadow-xs ring-4 ring-purple-100'
      : isFour
        ? 'bg-emerald-600 text-white shadow-xs ring-4 ring-emerald-100'
        : isExtra
          ? 'bg-amber-100 text-amber-800 font-numeric font-bold border border-amber-300'
          : runValue > 0
            ? 'bg-white text-gray-800 font-numeric font-bold border border-gray-300 shadow-2xs'
            : 'bg-gray-100 text-gray-400 font-extrabold border border-gray-200';

  return { isWicket, isSix, isFour, isExtra, runValue, badgeLabel, stripClass, feedClass };
}

function normalizeNewestFirst(items?: CommentaryItem[] | null): CommentaryItem[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  if (items.length === 1) return [...items];

  // Find first and last items with valid numeric over/ball to detect API order reliably
  const first = items.find((i) => i.over !== undefined) || items[0];
  const last = [...items].reverse().find((i) => i.over !== undefined) || items[items.length - 1];
  const firstVal = Number(first.over || 0) * 100 + Number(first.ball || 0);
  const lastVal = Number(last.over || 0) * 100 + Number(last.ball || 0);

  const isOldestFirst =
    firstVal < lastVal ||
    (firstVal === lastVal && Number(first.event_id || 0) < Number(last.event_id || 0));

  return isOldestFirst ? [...items].reverse() : [...items];
}

function parseOversToBalls(overs?: string | number | null): number {
  if (overs === undefined || overs === null) return 0;
  const parts = String(overs).split('.');
  const completed = Number(parts[0]) || 0;
  const ball = Number(parts[1]) || 0;
  return completed * 6 + ball;
}

function getLiveProgressRank(full?: FullMatchData | null): number {
  if (!full?.live) return 0;
  const inn = Number(full.live.live_inning_number || full.scorecard?.innings?.length || 1);
  const balls = parseOversToBalls(full.live.live_score?.overs);
  const runs = Number(full.live.live_score?.runs || 0);
  const wkts = Number(full.live.live_score?.wickets || 0);
  const comms = Array.isArray(full.live.commentaries) ? full.live.commentaries.length : 0;
  return inn * 1_000_000 + balls * 1_000 + runs + wkts * 10 + comms * 0.001;
}

function buildLiveSnapshotSignature(full?: FullMatchData | null): string {
  if (!full) return '';
  const m = full.match;
  const l = full.live;
  const ls = l?.live_score;
  const bats = (l?.batsmen || []).slice(0, 2).map((b) => `${b.batsman_id}:${b.runs}:${b.balls_faced}:${b.fours}:${b.sixes}`).join(',');
  const bowls = (l?.bowlers || []).slice(0, 2).map((b) => `${b.bowler_id}:${b.overs}:${b.runs_conceded}:${b.wickets}`).join(',');
  const comms = l?.commentaries || [];
  const lastC = comms[comms.length - 1];
  const firstC = comms[0];
  const inns = full.scorecard?.innings || [];
  const activeInn = inns[inns.length - 1];
  return [
    m?.status,
    m?.status_note,
    m?.equation,
    m?.teama?.scores_full,
    m?.teamb?.scores_full,
    l?.live_inning_number,
    l?.team_batting,
    ls?.runs,
    ls?.wickets,
    ls?.overs,
    ls?.runrate,
    ls?.required_runrate,
    bats,
    bowls,
    comms.length,
    lastC?.event_id || `${lastC?.over}.${lastC?.ball}`,
    firstC?.event_id || `${firstC?.over}.${firstC?.ball}`,
    inns.length,
    activeInn?.scores_full,
    activeInn?.batsmen?.length,
    activeInn?.bowlers?.length,
  ].join('|');
}

function mergeLiveMatchData(prev: FullMatchData | null, incoming: FullMatchData): FullMatchData {
  if (!prev) return incoming;

  // Reject stale out-of-order updates while match remains live
  const prevStatus = Number(prev.match?.status);
  const nextStatus = Number(incoming.match?.status);
  if (prevStatus === 3 && nextStatus === 3) {
    const prevRank = getLiveProgressRank(prev);
    const nextRank = getLiveProgressRank(incoming);
    if (nextRank > 0 && prevRank > 0 && nextRank < prevRank) {
      return prev;
    }
  }

  // Zero re-render if live visible state did not change
  if (buildLiveSnapshotSignature(prev) === buildLiveSnapshotSignature(incoming)) {
    return prev;
  }

  // Keep existing playing11/man_of_the_match references when unchanged
  const prevTeamASquadLen = prev.playing11?.teama?.squads?.length ?? 0;
  const prevTeamBSquadLen = prev.playing11?.teamb?.squads?.length ?? 0;
  const nextTeamASquadLen = incoming.playing11?.teama?.squads?.length ?? 0;
  const nextTeamBSquadLen = incoming.playing11?.teamb?.squads?.length ?? 0;
  const keepPlaying11 =
    Boolean(prev.playing11) &&
    prevTeamASquadLen > 0 &&
    prevTeamASquadLen === nextTeamASquadLen &&
    prevTeamBSquadLen === nextTeamBSquadLen;

  return {
    match: incoming.match,
    live: incoming.live ?? prev.live,
    scorecard:
      incoming.scorecard?.innings && incoming.scorecard.innings.length > 0
        ? incoming.scorecard
        : prev.scorecard,
    playing11: keepPlaying11 ? prev.playing11 : incoming.playing11,
    man_of_the_match: incoming.man_of_the_match ?? prev.man_of_the_match,
  };
}

function renderCompactBroadcastScore(
  rawScore?: string | null,
  options: { isUpcoming?: boolean; yetToBat?: boolean; size?: 'mobile' | 'desktop'; alignRight?: boolean } = {}
) {
  const { isUpcoming = false, yetToBat = false, size = 'mobile', alignRight = true } = options;
  const { previous, score, overs } = formatCompactScoreParts(rawScore);

  if (!score) {
    if (yetToBat || isUpcoming) {
      return (
        <span className={size === 'desktop' ? 'text-sm sm:text-base font-medium text-gray-500' : 'text-xs font-medium text-gray-500'}>
          Yet to bat
        </span>
      );
    }
    return (
      <span className={size === 'desktop' ? 'text-xl font-bold text-gray-400' : 'text-xs font-medium text-gray-400'}>
        —
      </span>
    );
  }

  const prevCls =
    size === 'desktop'
      ? 'text-lg sm:text-xl font-semibold text-gray-500 whitespace-nowrap'
      : 'text-xs font-semibold text-gray-500 whitespace-nowrap';
  const mainCls =
    size === 'desktop'
      ? 'text-2xl sm:text-3xl font-black text-gray-950 whitespace-nowrap tracking-tight'
      : 'text-[15px] font-extrabold text-gray-950 whitespace-nowrap';
  const ovCls =
    size === 'desktop'
      ? 'text-xs sm:text-sm font-semibold text-gray-500 whitespace-nowrap'
      : 'text-[11px] font-medium text-gray-500 whitespace-nowrap';

  return (
    <span
      className={`inline-flex items-baseline gap-1.5 flex-wrap ${alignRight ? 'justify-end text-right' : 'justify-start md:justify-end'
        }`}
    >
      {previous && <span className={prevCls}>{previous}</span>}
      <span className={mainCls}>{score}</span>
      {overs && <span className={ovCls}>{overs}</span>}
    </span>
  );
}

export default function MatchDetailPage() {
  const { matchId } = useParams<{ matchId: string }>();
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<FullMatchData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Main UI Tabs (Live & Commentary first, Scorecard second)
  const [activeTab, setActiveTab] = useState<'commentary' | 'scorecard' | 'stats' | 'playing11' | 'info'>('commentary');
  const [activeInnings, setActiveInnings] = useState(0);

  // Commentary Filter & Per-Inning Commentary API
  const [commentaryFilter, setCommentaryFilter] = useState<'all' | 'wickets' | 'boundaries'>('all');
  const [selectedCommInning, setSelectedCommInning] = useState<number | null>(null);
  const [inningCommentaries, setInningCommentaries] = useState<CommentaryItem[] | null>(null);
  const [loadingInningComm, setLoadingInningComm] = useState(false);

  // Real-time Stream Live Odds
  const [streamOdds, setStreamOdds] = useState<MatchOddsResponse | null>(null);

  // Player Career Statistics Modal state
  const [selectedPlayer, setSelectedPlayer] = useState<{ id: number | string; name: string } | null>(null);

  // Polling & concurrency guards to prevent overlapping or stale score overwrites
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scoreSyncInFlightRef = useRef(false);

  // Live celebration state (4, 6, match win / loss / draw — live transitions only)
  const [celebrationEvent, setCelebrationEvent] = useState<LiveCelebrationEvent | null>(null);
  const celebrationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const celebrationInitRef = useRef(false);
  const lastCelebratedBallKeyRef = useRef('');
  const lastCelebratedStatusRef = useRef<number | null>(null);

  const showCelebration = (ev: LiveCelebrationEvent, durationMs: number) => {
    if (celebrationTimerRef.current) clearTimeout(celebrationTimerRef.current);
    setCelebrationEvent(ev);
    celebrationTimerRef.current = setTimeout(() => {
      setCelebrationEvent(null);
    }, durationMs);
  };

  const evaluateLiveCelebration = (incoming: FullMatchData) => {
    const newestComms = normalizeNewestFirst(incoming.live?.commentaries);
    const latestBall = newestComms.find(isRealDelivery);
    const latestBallKey = latestBall
      ? String(latestBall.event_id || `${latestBall.over}.${latestBall.ball}:${latestBall.run}`)
      : '';
    const statusNum = Number(incoming.match?.status || 0);

    // Seed baselines on initial page load so historical events never re-trigger celebrations
    if (!celebrationInitRef.current) {
      celebrationInitRef.current = true;
      lastCelebratedBallKeyRef.current = latestBallKey;
      lastCelebratedStatusRef.current = statusNum;
      return;
    }

    const prevStatus = lastCelebratedStatusRef.current;
    lastCelebratedStatusRef.current = statusNum;

    // 1. Live -> Completed Result Celebration (Win / Tough Loss / Draw)
    if (prevStatus === 3 && statusNum === 2) {
      const resultText = (incoming.match?.status_note || incoming.match?.equation || incoming.match?.result || '').trim();
      if (/draw|drawn|tied|tie|no result|abandoned/i.test(resultText)) {
        showCelebration(
          {
            id: `result_draw_${Date.now()}`,
            kind: 'draw',
            headline: 'Match Complete',
            subline: resultText || 'Match ended in a draw / tie',
          },
          4000
        );
        return;
      }

      const teamAName = (incoming.match?.teama?.name || '').trim();
      const teamAShort = (incoming.match?.teama?.short_name || '').trim();
      const teamBName = (incoming.match?.teamb?.name || '').trim();
      const teamBShort = (incoming.match?.teamb?.short_name || '').trim();
      const indiaSideRegex = /^(india|india women|ind|ind-w)$/i;
      const hasIndiaSide =
        indiaSideRegex.test(teamAName) ||
        indiaSideRegex.test(teamAShort) ||
        indiaSideRegex.test(teamBName) ||
        indiaSideRegex.test(teamBShort);

      const indiaWonRegex = /\b(india|india women|ind|ind-w)\b.*\bwon\b/i;
      const winId = Number(incoming.match?.winning_team_id || 0);
      const indiaTeamId = indiaSideRegex.test(teamAName) || indiaSideRegex.test(teamAShort)
        ? Number(incoming.match?.teama?.team_id || 0)
        : indiaSideRegex.test(teamBName) || indiaSideRegex.test(teamBShort)
          ? Number(incoming.match?.teamb?.team_id || 0)
          : 0;
      const indiaWonById = winId > 0 && indiaTeamId > 0 && winId === indiaTeamId;
      const indiaLost = hasIndiaSide && !indiaWonById && !indiaWonRegex.test(resultText) && /\bwon\b/i.test(resultText);

      if (indiaLost) {
        showCelebration(
          {
            id: `result_loss_${Date.now()}`,
            kind: 'loss',
            headline: 'Heartbreaker • Well Fought',
            subline: resultText || 'Match finished — tough defeat',
          },
          4400
        );
      } else {
        showCelebration(
          {
            id: `result_win_${Date.now()}`,
            kind: 'win',
            headline: 'Victory!',
            subline: resultText || 'Match won!',
          },
          4400
        );
      }
      return;
    }

    // 2. Live Delivery Boundary Celebration (6 & 4)
    if (statusNum === 3 && latestBall && latestBallKey && latestBallKey !== lastCelebratedBallKeyRef.current) {
      lastCelebratedBallKeyRef.current = latestBallKey;
      const isSix = Boolean(latestBall.six) || Number(latestBall.run) === 6;
      const isFour = Boolean(latestBall.four) || Number(latestBall.run) === 4;
      if (isSix) {
        showCelebration(
          {
            id: `six_${latestBallKey}_${Date.now()}`,
            kind: 'six',
            headline: '6 • Maximum!',
            subline: latestBall.commentary?.split(',').slice(0, 2).join(', ') || `Over ${latestBall.over}.${latestBall.ball}`,
          },
          2700
        );
      } else if (isFour) {
        showCelebration(
          {
            id: `four_${latestBallKey}_${Date.now()}`,
            kind: 'four',
            headline: '4 • Boundary!',
            subline: latestBall.commentary?.split(',').slice(0, 2).join(', ') || `Over ${latestBall.over}.${latestBall.ball}`,
          },
          2400
        );
      }
    } else if (latestBallKey) {
      lastCelebratedBallKeyRef.current = latestBallKey;
    }
  };

  const applyIncomingMatchData = (incoming: FullMatchData) => {
    publishLiveMatchSummary(incoming);
    evaluateLiveCelebration(incoming);
    setData((prev) => mergeLiveMatchData(prev, incoming));
  };

  useEffect(() => {
    if (!matchId) return;
    celebrationInitRef.current = false;
    lastCelebratedBallKeyRef.current = '';
    lastCelebratedStatusRef.current = null;
    setCelebrationEvent(null);

    try {
      window.scrollTo({ top: 0, behavior: 'auto' });
    } catch {
      window.scrollTo(0, 0);
    }
    let isMounted = true;

    async function loadInitialData() {
      setLoading(true);
      setError(null);
      try {
        const fullData = await getFullMatchData(Number(matchId));
        if (!isMounted) return;
        evaluateLiveCelebration(fullData);
        setData(fullData);

        // Default active innings to latest inning if available
        if (fullData.scorecard?.innings?.length) {
          setActiveInnings(fullData.scorecard.innings.length - 1);
        }

        // Determine active tab: query param or default to Live & Commentary
        const requestedTab = searchParams.get('tab');
        if (
          requestedTab === 'scorecard' ||
          requestedTab === 'commentary' ||
          requestedTab === 'stats' ||
          requestedTab === 'playing11' ||
          requestedTab === 'info'
        ) {
          setActiveTab(requestedTab);
        } else {
          setActiveTab('commentary');
        }
      } catch (err: any) {
        if (!isMounted) return;
        setError(err.message || 'Failed to load match details');
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadInitialData();

    return () => {
      isMounted = false;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      if (celebrationTimerRef.current) clearTimeout(celebrationTimerRef.current);
    };
  }, [matchId]);

  // Ultra-fast non-overlapping live polling (1s cadence) ONLY when match is LIVE (status === 3), tab visible, & online
  const isCurrentlyLive = data?.match?.status === 3;
  useEffect(() => {
    if (!matchId || !isCurrentlyLive) {
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    let active = true;
    const scheduleNext = (delayMs = 1000) => {
      if (!active) return;
      if (pollTimerRef.current) clearTimeout(pollTimerRef.current);
      pollTimerRef.current = setTimeout(() => {
        void syncLiveScorecard(false);
      }, delayMs);
    };

    const syncLiveScorecard = async (bypassCache = false) => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.hidden) {
        scheduleNext(1000);
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        scheduleNext(1000);
        return;
      }
      if (scoreSyncInFlightRef.current) {
        scheduleNext(1000);
        return;
      }
      scoreSyncInFlightRef.current = true;
      try {
        const updated = await getFullMatchData(Number(matchId), bypassCache);
        if (active) applyIncomingMatchData(updated);
      } catch {
        // Silent catch for background polling
      } finally {
        scoreSyncInFlightRef.current = false;
        scheduleNext(1000);
      }
    };

    scheduleNext(1000);
    const onResume = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void syncLiveScorecard(true);
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onResume);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', onResume);
    }

    return () => {
      active = false;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onResume);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', onResume);
      }
    };
  }, [matchId, isCurrentlyLive]);

  // Subscribe to Realtime PUSH + Edge Broadcast + Ball Event Stream for sub-300ms internal live updates
  const matchLiveStatus = data?.match?.status === 3;
  useEffect(() => {
    if (!matchId || !data?.match) return;
    let active = true;
    let fastSyncInFlight = false;
    const triggerFastScoreSync = () => {
      if (!active || fastSyncInFlight) return;
      fastSyncInFlight = true;
      invalidateLiveMatchCache(matchId);
      void getFullMatchData(Number(matchId), true)
        .then((updated) => {
          if (active) applyIncomingMatchData(updated);
        })
        .catch(() => { })
        .finally(() => {
          fastSyncInFlight = false;
        });
    };

    const sub = subscribeToMatchLiveStream(matchId, matchLiveStatus, {
      onOddsUpdate: (odds) => setStreamOdds(odds),
      onBallEvent: () => triggerFastScoreSync(),
      onReconnect: () => triggerFastScoreSync(),
      onPushPayload: (payload) => {
        // Apply pushed score payload directly in < 10ms without extra HTTP round-trip
        if (payload?.raw && (payload.raw.live || payload.raw.match_info || payload.raw.scorecard)) {
          try {
            const normalized = normalizeFullMatchPayload(payload.raw);
            if (active) applyIncomingMatchData(normalized);
            return;
          } catch {
            // Fall through to forced sync if payload was partial
          }
        }
        triggerFastScoreSync();
      },
    });
    return () => {
      active = false;
      sub.unsubscribe();
    };
  }, [matchId, matchLiveStatus, Boolean(data?.match)]);

  // Fetch pre-match odds once for upcoming matches (live matches receive odds via liveStreamService)
  const matchUpcomingStatus = data?.match?.status === 1;
  useEffect(() => {
    if (!matchId || !matchUpcomingStatus) return;
    let active = true;
    getMatchOdds(matchId)
      .then((res) => {
        if (active && res) setStreamOdds(res);
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [matchId, matchUpcomingStatus]);

  // Fetch per-inning commentary via Match Innings Commentary API when user selects an innings
  useEffect(() => {
    if (!matchId || !selectedCommInning) {
      setInningCommentaries(null);
      return;
    }
    let active = true;
    setLoadingInningComm(true);
    getMatchInningsCommentary(matchId, selectedCommInning)
      .then((res) => {
        if (active) setInningCommentaries(normalizeNewestFirst(res?.commentaries));
      })
      .catch(() => {
        if (active) setInningCommentaries([]);
      })
      .finally(() => {
        if (active) setLoadingInningComm(false);
      });
    return () => {
      active = false;
    };
  }, [matchId, selectedCommInning]);

  const handleOpenPlayerStats = (id: number | string, name: string) => {
    setSelectedPlayer({ id, name });
  };

  // Normalize commentary newest-first so latest over & delivery are ALWAYS at the top
  const liveLatestCommentaries = useMemo(
    () => normalizeNewestFirst(data?.live?.commentaries),
    [data?.live?.commentaries]
  );

  // Show ONLY the current (latest) over's deliveries in strict chronological order — never mix in previous over balls
  const currentOverBallsChrono = useMemo(() => {
    const latestDelivery = liveLatestCommentaries.find(isRealDelivery);
    if (!latestDelivery || latestDelivery.over === undefined || latestDelivery.over === null) {
      return [];
    }
    const targetOver = String(latestDelivery.over);
    return liveLatestCommentaries
      .filter((c) => isRealDelivery(c) && String(c.over) === targetOver)
      .sort(
        (a, b) =>
          (Number(a.ball || 0) - Number(b.ball || 0)) ||
          (Number(a.event_id || 0) - Number(b.event_id || 0))
      );
  }, [liveLatestCommentaries]);

  const allCommentaries: CommentaryItem[] =
    selectedCommInning && inningCommentaries !== null
      ? inningCommentaries
      : liveLatestCommentaries;

  const wicketsCount = useMemo(() => {
    return allCommentaries.filter(isWicketEvent).length;
  }, [allCommentaries]);

  const boundariesCount = useMemo(() => {
    return allCommentaries.filter((c) => c.four || c.six || c.run === 4 || c.run === 6).length;
  }, [allCommentaries]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6 select-none">
        <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-5 animate-pulse">
          {/* Breadcrumb skeleton */}
          <div className="flex items-center gap-2">
            <div className="w-4 h-4 bg-gray-200 rounded" />
            <div className="w-32 h-4 bg-gray-200 rounded" />
          </div>

          {/* Hero Match Header Skeleton */}
          <div className="bg-white rounded-md border border-gray-200/80 p-5 sm:p-7 shadow-xs">
            <div className="flex items-center justify-between pb-4 border-b border-gray-100">
              <div className="h-4 w-48 bg-gray-200 rounded" />
              <div className="h-6 w-16 bg-gray-200 rounded-full" />
            </div>

            <div className="py-6 sm:py-8 grid grid-cols-1 md:grid-cols-11 gap-4 items-center">
              {/* Team A */}
              <div className="md:col-span-5 flex items-center justify-start md:justify-end gap-3.5">
                <div className="space-y-2 text-left md:text-right">
                  <div className="h-5 w-28 bg-gray-200 rounded" />
                  <div className="h-7 w-20 bg-gray-200 rounded" />
                </div>
                <div className="w-14 h-14 rounded-full bg-gray-200 flex-shrink-0" />
              </div>

              {/* VS Divider */}
              <div className="md:col-span-1 text-center">
                <div className="h-6 w-8 bg-gray-200 rounded mx-auto" />
              </div>

              {/* Team B */}
              <div className="md:col-span-5 flex items-center justify-start gap-3.5">
                <div className="w-14 h-14 rounded-full bg-gray-200 flex-shrink-0" />
                <div className="space-y-2 text-left">
                  <div className="h-5 w-28 bg-gray-200 rounded" />
                  <div className="h-7 w-20 bg-gray-200 rounded" />
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-gray-100 flex items-center justify-between">
              <div className="h-4 w-64 bg-gray-200 rounded" />
              <div className="h-4 w-32 bg-gray-100 rounded" />
            </div>
          </div>

          {/* Tabs skeleton */}
          <div className="flex gap-2 border-b border-gray-200 pb-2">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-9 w-24 bg-gray-200 rounded-lg" />
            ))}
          </div>

          {/* Content columns skeleton */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-8 bg-white rounded-md border border-gray-200 p-5 space-y-4">
              <div className="h-6 w-40 bg-gray-200 rounded" />
              <div className="space-y-3 pt-2">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <div key={i} className="flex justify-between items-center py-2 border-b border-gray-100">
                    <div className="h-4 w-36 bg-gray-200 rounded" />
                    <div className="h-4 w-12 bg-gray-200 rounded" />
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 bg-white rounded-md border border-gray-200 p-5 space-y-4">
              <div className="h-6 w-32 bg-gray-200 rounded" />
              <div className="space-y-3 pt-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="space-y-1.5 py-1">
                    <div className="h-3 w-20 bg-gray-100 rounded" />
                    <div className="h-4 w-44 bg-gray-200 rounded" />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (error || !data || !data.match) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f8fafc] px-4">
        <div className="text-center max-w-md bg-white border border-gray-200 p-8 rounded-md shadow-sm">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-3" />
          <h2 className="text-lg font-bold text-gray-900 mb-2">Unable to Load Match</h2>
          <p className="text-gray-500 text-sm mb-6">{error || 'Match details could not be retrieved'}</p>
          <Link
            to="/"
            className="inline-flex items-center gap-2 bg-red-600 hover:bg-red-700 text-white px-5 py-2.5 rounded-lg text-sm font-semibold transition"
          >
            <ArrowLeft className="w-4 h-4" /> Back to Live Matches
          </Link>
        </div>
      </div>
    );
  }

  const { match, scorecard, playing11, live, man_of_the_match } = data;
  const isLive = match.status === 3;
  const isUpcoming = match.status === 1;
  const innings: Innings[] = scorecard?.innings || [];

  // Playing XI squads
  const teamASquads: SquadPlayer[] = playing11?.teama?.squads || [];
  const teamBSquads: SquadPlayer[] = playing11?.teamb?.squads || [];

  // Filter playing 11 vs substitutes
  const teamAPlaying11 = teamASquads.filter((p) => p.playing11 === true || p.playing11 === 'true');
  const teamBPlaying11 = teamBSquads.filter((p) => p.playing11 === true || p.playing11 === 'true');
  const teamABench = teamASquads.filter((p) => p.playing11 === false || p.playing11 === 'false' || p.substitute === true || p.substitute === 'true');
  const teamBBench = teamBSquads.filter((p) => p.playing11 === false || p.playing11 === 'false' || p.substitute === true || p.substitute === 'true');

  // Helper to parse delivery text into bowler, batsman, outcome, and narrative description
  const parseDeliveryCommentary = (commText: any) => {
    if (!commText || typeof commText !== 'string') return { bowler: '', batsman: '', outcome: '', description: '' };
    const m1 = commText.match(/^([^,]+?)\s+to\s+([^,]+?),\s*([^,]+?),\s*(.*)$/i);
    if (m1) {
      return {
        bowler: m1[1].trim(),
        batsman: m1[2].trim(),
        outcome: m1[3].trim(),
        description: m1[4].trim(),
      };
    }
    const m2 = commText.match(/^([^,]+?)\s+to\s+([^,]+?),\s*(.*)$/i);
    if (m2) {
      return {
        bowler: m2[1].trim(),
        batsman: m2[2].trim(),
        outcome: '',
        description: m2[3].trim(),
      };
    }
    return {
      bowler: '',
      batsman: '',
      outcome: '',
      description: commText,
    };
  };

  const filteredCommentaries = allCommentaries.filter((c) => {
    if (commentaryFilter === 'wickets') {
      return isWicketEvent(c);
    }
    if (commentaryFilter === 'boundaries') {
      return c.four || c.six || c.run === 4 || c.run === 6;
    }
    return true;
  });

  return (
    <div className="min-h-screen bg-[#f8fafc] text-gray-800 pb-14 antialiased select-none">
      <LiveEventCelebration event={celebrationEvent} />
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* ============================================================ */}
        {/* 1A. MOBILE MATCH CARD (Compact Broadcast Style, Minimal Radius) */}
        {/* ============================================================ */}
        <div className="sm:hidden bg-white border border-gray-200/90 rounded-md p-3.5 shadow-xs space-y-2.5">
          {/* Header: Competition / Format & Live Badge */}
          <div className="flex items-center justify-between gap-2 min-h-[20px]">
            <span className="text-[11px] font-semibold text-gray-600 truncate min-w-0">
              {match.title || match.subtitle || match.competition?.title}
              {match.venue?.name ? ` · ${match.venue.name}` : ''}
            </span>
            {isLive ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider text-white bg-[#0f7b3f] shrink-0">
                <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                LIVE
              </span>
            ) : (
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${isUpcoming ? 'bg-[#eef2f8] text-[#1e40af]' : 'bg-gray-100 text-gray-700'
                  }`}
              >
                {getMatchStatusLabel(match.status)}
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            {/* Team A Row */}
            <div className="flex items-center justify-between gap-3 min-h-[24px]">
              <div className="flex items-center gap-2 min-w-0 shrink-0">
                <TeamFlag
                  teamName={match.teama?.name}
                  shortName={match.teama?.short_name}
                  logoUrl={match.teama?.logo_url}
                  size="sm"
                />
                <span className="font-bold text-sm text-gray-900 tracking-tight">
                  {match.teama?.short_name || match.teama?.name}
                </span>
              </div>
              <div className="font-numeric leading-none">
                {renderCompactBroadcastScore(
                  match.teama?.scores_full ||
                  (match.teama?.scores && match.teama?.overs
                    ? `${match.teama.scores} (${match.teama.overs} ov)`
                    : match.teama?.scores),
                  {
                    isUpcoming,
                    yetToBat: isLive && !(match.teama?.scores_full || match.teama?.scores) && Boolean(match.teamb?.scores_full || match.teamb?.scores),
                    size: 'mobile',
                  }
                )}
              </div>
            </div>

            {/* Team B Row */}
            <div className="flex items-center justify-between gap-3 min-h-[24px]">
              <div className="flex items-center gap-2 min-w-0 shrink-0">
                <TeamFlag
                  teamName={match.teamb?.name}
                  shortName={match.teamb?.short_name}
                  logoUrl={match.teamb?.logo_url}
                  size="sm"
                />
                <span className="font-bold text-sm text-gray-900 tracking-tight">
                  {match.teamb?.short_name || match.teamb?.name}
                </span>
              </div>
              <div className="font-numeric leading-none">
                {renderCompactBroadcastScore(
                  match.teamb?.scores_full ||
                  (match.teamb?.scores && match.teamb?.overs
                    ? `${match.teamb.scores} (${match.teamb.overs} ov)`
                    : match.teamb?.scores),
                  {
                    isUpcoming,
                    yetToBat: isLive && !(match.teamb?.scores_full || match.teamb?.scores) && Boolean(match.teama?.scores_full || match.teama?.scores),
                    size: 'mobile',
                  }
                )}
              </div>
            </div>
          </div>

          {/* Result / Equation */}
          {(match.equation || match.status_note) && (
            <div className="pt-2 border-t border-gray-100 text-[11.5px] font-normal text-gray-700">
              <HighlightedStatusText text={match.equation || match.status_note} />
            </div>
          )}
        </div>

        {/* ============================================================ */}
        {/* 1B. DESKTOP MATCH HEADER HERO BANNER (Full Broadcast View)    */}
        {/* ============================================================ */}
        <div className="hidden sm:block bg-white border border-gray-200 rounded-md shadow-xs overflow-hidden">
          <div className="p-5 sm:p-6 md:p-7">
            {/* Competition Title & Match Status */}
            <div className="flex flex-wrap items-center justify-between gap-3 mb-5 pb-3.5 border-b border-gray-100">
              <div className="text-xs font-bold text-gray-600 uppercase tracking-wider flex items-center gap-2 flex-wrap">
                <Trophy className="w-4 h-4 text-red-600" />
                {match.competition?.cid ? (
                  <Link
                    to={`/series?cid=${match.competition.cid}`}
                    className="hover:text-red-600 hover:underline transition"
                  >
                    {match.competition?.title || 'International Cricket'}
                  </Link>
                ) : (
                  <span>{match.competition?.title || 'International Cricket'}</span>
                )}
                {match.format_str && (
                  <span className="px-2 py-0.5 rounded bg-gray-100 text-gray-800 border border-gray-200 font-extrabold text-[10px]">
                    {match.format_str}
                  </span>
                )}
              </div>

              <div className="flex items-center gap-2">
                {isLive ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider text-white bg-[#0f7b3f] shrink-0">
                    <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                    LIVE
                  </span>
                ) : (
                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-full shrink-0 ${isUpcoming ? 'bg-[#eef2f8] text-[#1e40af]' : 'bg-gray-100 text-gray-700'
                      }`}
                  >
                    {match.status === 2 ? 'Result' : getMatchStatusLabel(match.status)}
                  </span>
                )}
              </div>
            </div>

            {/* Teams, Rectangular Flags, and Scores */}
            <div className="grid grid-cols-1 md:grid-cols-11 gap-4 md:gap-5 items-center py-1">
              {/* Team A */}
              <div className="md:col-span-5 flex items-center gap-3.5">
                <TeamFlag
                  teamName={match.teama?.name}
                  shortName={match.teama?.short_name}
                  logoUrl={match.teama?.logo_url}
                  size="xl"
                />
                <div className="min-w-0">
                  <h2 className="text-base sm:text-lg font-black text-gray-900 truncate">
                    {match.teama?.name}
                  </h2>
                  <div className="mt-1 font-numeric leading-none">
                    {renderCompactBroadcastScore(
                      match.teama?.scores_full ||
                      (match.teama?.scores && match.teama?.overs
                        ? `${match.teama.scores} (${match.teama.overs} ov)`
                        : match.teama?.scores),
                      {
                        isUpcoming,
                        yetToBat: isLive && !(match.teama?.scores_full || match.teama?.scores) && Boolean(match.teamb?.scores_full || match.teamb?.scores),
                        size: 'desktop',
                        alignRight: false,
                      }
                    )}
                  </div>
                </div>
              </div>

              {/* VS & Match State Divider */}
              <div className="md:col-span-1 text-center py-2 md:py-0 border-y md:border-y-0 md:border-x border-gray-100 flex flex-col items-center justify-center">
                <span className="text-xs font-black text-gray-400 tracking-widest uppercase">VS</span>
                {isLive && (
                  <span className="text-[10px] text-[#0f7b3f] font-extrabold flex items-center gap-1 mt-1">
                    <Radio className="w-3 h-3 animate-pulse" /> LIVE
                  </span>
                )}
              </div>

              {/* Team B */}
              <div className="md:col-span-5 flex items-center justify-start md:justify-end gap-3.5 text-left md:text-right">
                <div className="min-w-0 order-2 md:order-1">
                  <h2 className="text-base sm:text-lg font-black text-gray-900 truncate">
                    {match.teamb?.name}
                  </h2>
                  <div className="mt-1 font-numeric leading-none">
                    {renderCompactBroadcastScore(
                      match.teamb?.scores_full ||
                      (match.teamb?.scores && match.teamb?.overs
                        ? `${match.teamb.scores} (${match.teamb.overs} ov)`
                        : match.teamb?.scores),
                      {
                        isUpcoming,
                        yetToBat: isLive && !(match.teamb?.scores_full || match.teamb?.scores) && Boolean(match.teama?.scores_full || match.teama?.scores),
                        size: 'desktop',
                        alignRight: false,
                      }
                    )}
                  </div>
                </div>
                <TeamFlag
                  teamName={match.teamb?.name}
                  shortName={match.teamb?.short_name}
                  logoUrl={match.teamb?.logo_url}
                  size="xl"
                  className="order-1 md:order-2"
                />
              </div>
            </div>

            {/* Match Equation or Status Note */}
            {(match.equation || match.status_note) && (
              <div className="mt-5 p-3 rounded-md bg-slate-900 text-white text-center shadow-xs">
                <p className="text-xs sm:text-sm font-medium text-slate-200 tracking-tight">
                  <HighlightedStatusText
                    text={match.equation || match.status_note}
                    highlightClassName="font-extrabold text-white"
                  />
                </p>
              </div>
            )}

            {/* Venue, Date, Toss & Officials */}
            <div className="flex flex-wrap items-center justify-center gap-y-2 gap-x-5 mt-4 text-xs text-gray-500">
              {match.venue?.name && (
                <span className="flex items-center gap-1.5 font-medium">
                  <MapPin className="w-3.5 h-3.5 text-gray-400" />
                  {match.venue.name}
                  {match.venue.location ? `, ${match.venue.location}` : ''}
                </span>
              )}
              {match.date_start && (
                <span className="flex items-center gap-1.5 font-medium">
                  <Calendar className="w-3.5 h-3.5 text-gray-400" />
                  {formatMatchDate(match.date_start)}
                </span>
              )}
              {match.toss?.text && (
                <span className="flex items-center gap-1.5 text-gray-700 bg-gray-50 px-2.5 py-1 rounded-md border border-gray-200 font-medium">
                  <Coins className="w-3.5 h-3.5 text-amber-500" />
                  <span className="font-bold text-gray-900">Toss:</span>
                  <span>{match.toss.text}</span>
                </span>
              )}
            </div>
          </div>
        </div>

        {/* ============================================================ */}
        {/* 2. LIVE MATCH SITUATION (Modern Clean Streamlined Widget)    */}
        {/* ============================================================ */}
        {isLive && live && (
          <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
            {/* Top Bar: Team, Inning, Score & Key Rates */}
            <div className="p-3.5 sm:p-4 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse shrink-0" />
                <div>
                  <div className="text-[10.5px] font-bold text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
                    <span>{live.team_batting || 'Batting Team'}</span>
                    <span className="text-gray-500">•</span>
                    <span>Innings #{live.live_inning_number || 1}</span>
                  </div>
                  <div className="text-xl sm:text-2xl font-black font-numeric text-white tracking-tight flex items-center gap-2 mt-0.5">
                    <span>{live.live_score?.runs}/{live.live_score?.wickets}</span>
                    <span className="text-xs sm:text-sm font-semibold text-gray-400 font-numeric">
                      ({live.live_score?.overs} ov)
                    </span>
                  </div>
                </div>
              </div>

              {/* Rates & Equation Pills */}
              <div className="flex items-center gap-2 text-xs font-numeric flex-wrap">
                <div className="bg-white/10 backdrop-blur-xs px-2.5 py-1 rounded-lg border border-white/10 flex items-center gap-1.5">
                  <span className="text-[10px] text-gray-300 font-bold uppercase">CRR</span>
                  <span className="font-black text-emerald-400">{live.live_score?.runrate || '—'}</span>
                </div>
                {Boolean(live.live_score?.target && Number(live.live_score.target) > 0) && (
                  <div className="bg-white/10 backdrop-blur-xs px-2.5 py-1 rounded-lg border border-white/10 flex items-center gap-1.5">
                    <span className="text-[10px] text-gray-300 font-bold uppercase">Target</span>
                    <span className="font-black text-amber-400">{live.live_score?.target}</span>
                  </div>
                )}
                {Boolean(live.live_score?.required_runrate && String(live.live_score.required_runrate).trim().length > 0) && (
                  <div className="bg-white/10 backdrop-blur-xs px-2.5 py-1 rounded-lg border border-white/10 flex items-center gap-1.5">
                    <span className="text-[10px] text-gray-300 font-bold uppercase">RRR</span>
                    <span className="font-black text-rose-400">{live.live_score?.required_runrate}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Crease Action: Batters and Bowlers in a Unified Clean Card */}
            <div className="divide-y divide-gray-100">
              {/* Batters at Crease */}
              <div className="p-3 sm:p-4">
                <div className="grid grid-cols-12 gap-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2 px-1">
                  <div className="col-span-6 sm:col-span-5 text-left">Batters at Crease</div>
                  <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric">
                    <span>R</span>
                    <span>B</span>
                    <span>4s</span>
                    <span>6s</span>
                    <span>SR</span>
                  </div>
                </div>

                <div className="space-y-1">
                  {live.batsmen && live.batsmen.length > 0 ? (
                    live.batsmen.slice(0, 2).map((bat, idx) => {
                      const isStriker = idx === 0;
                      return (
                        <div
                          key={idx}
                          className={`grid grid-cols-12 gap-1 px-2.5 py-2 rounded-md items-center transition ${isStriker ? 'bg-red-50/40 border border-red-100/80' : 'bg-gray-50/60 border border-transparent'
                            }`}
                        >
                          <div className="col-span-6 sm:col-span-5 min-w-0 pr-1">
                            <button
                              type="button"
                              onClick={() => handleOpenPlayerStats(bat.batsman_id, bat.name)}
                              className="text-left font-extrabold text-blue-600 hover:text-red-600 text-xs sm:text-sm tracking-tight truncate flex items-center gap-1.5 transition cursor-pointer"
                            >
                              <span>{bat.name}</span>
                              {isStriker && <span className="text-red-600 font-black text-sm">*</span>}
                            </button>
                            {isStriker && (
                              <span className="text-[10px] text-red-600 font-semibold uppercase tracking-wider">
                                On Strike
                              </span>
                            )}
                          </div>
                          <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric text-xs sm:text-sm items-center">
                            <span className="font-black text-gray-950">{bat.runs}</span>
                            <span className="text-gray-600">{bat.balls_faced}</span>
                            <span className="text-gray-600">{bat.fours ?? 0}</span>
                            <span className="text-gray-600">{bat.sixes ?? 0}</span>
                            <span className="text-gray-500 text-[11px] sm:text-xs">{bat.strike_rate}</span>
                          </div>
                        </div>
                      );
                    })
                  ) : (
                    <div className="text-xs text-gray-400 italic p-2">Waiting for batters at crease...</div>
                  )}
                </div>
              </div>

              {/* Current Bowler (Only the active bowler on strike end) */}
              <div className="p-3 sm:p-4 bg-gray-50/30">
                <div className="grid grid-cols-12 gap-1 text-[11px] font-bold text-gray-400 uppercase tracking-wider mb-2 px-1">
                  <div className="col-span-6 sm:col-span-5 text-left">Current Bowler</div>
                  <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric">
                    <span>O</span>
                    <span>M</span>
                    <span>R</span>
                    <span>W</span>
                    <span>ECO</span>
                  </div>
                </div>

                <div className="space-y-1">
                  {live.bowlers && live.bowlers.length > 0 ? (() => {
                    const latestBall = liveLatestCommentaries.find((c) => isRealDelivery(c) && c.bowler_id);
                    const activeBowler =
                      (latestBall?.bowler_id
                        ? live.bowlers.find((b) => String(b.bowler_id) === String(latestBall.bowler_id))
                        : undefined) || live.bowlers[0];
                    return (
                      <div className="grid grid-cols-12 gap-1 px-2.5 py-2 rounded-md items-center bg-white border border-gray-200/70 shadow-2xs">
                        <div className="col-span-6 sm:col-span-5 min-w-0 pr-1">
                          <button
                            type="button"
                            onClick={() => handleOpenPlayerStats(activeBowler.bowler_id, activeBowler.name)}
                            className="text-left font-extrabold text-blue-600 hover:text-red-600 text-xs sm:text-sm tracking-tight truncate block transition cursor-pointer"
                          >
                            {activeBowler.name}
                          </button>
                        </div>
                        <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric text-xs sm:text-sm items-center">
                          <span className="text-gray-800 font-semibold">{activeBowler.overs}</span>
                          <span className="text-gray-600">{activeBowler.maidens}</span>
                          <span className="text-gray-600">{activeBowler.runs_conceded}</span>
                          <span className="font-black text-red-600">{activeBowler.wickets}</span>
                          <span className="text-gray-500 text-[11px] sm:text-xs">{activeBowler.econ}</span>
                        </div>
                      </div>
                    );
                  })() : (
                    <div className="text-xs text-gray-400 italic p-2">Bowler being assigned...</div>
                  )}
                </div>
              </div>

              {/* Sleek Broadcast Current Over Balls Strip (Current Over Only — No Previous Over Balls) */}
              {currentOverBallsChrono.length > 0 && (() => {
                const overRuns = currentOverBallsChrono.reduce(
                  (sum, b) => sum + Number(b.run || 0),
                  0
                );
                const overWickets = currentOverBallsChrono.filter(isWicketEvent).length;

                // EntitySport delivery `over` is completed-overs (0-indexed: 0.1..0.6 = Over 1, 98.1..98.6 = Over 99)
                const rawOverNum = Number(currentOverBallsChrono[0]?.over);
                const displayOverNumber = Number.isFinite(rawOverNum)
                  ? rawOverNum + 1
                  : currentOverBallsChrono[0]?.over;

                const latestComm = currentOverBallsChrono[currentOverBallsChrono.length - 1];
                const latestVisual = latestComm ? getDeliveryVisual(latestComm) : null;
                const legalBallsBowled = currentOverBallsChrono.filter(
                  (c) => Number(c.wide_run || 0) === 0 && Number(c.noball_run || 0) === 0
                ).length;
                const remainingBalls = Math.max(0, 6 - legalBallsBowled);

                return (
                  <div className="px-3.5 sm:px-4 py-3 bg-gray-50/75 border-t border-gray-200/80 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
                        <div className="inline-flex items-center gap-1.5 shrink-0">
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              remainingBalls === 0 ? 'bg-emerald-600' : 'bg-red-600 animate-pulse'
                            }`}
                          />
                          <span className="text-[11px] font-extrabold text-gray-900 uppercase tracking-wider font-numeric">
                            Over {displayOverNumber}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide px-2 py-2 -my-2">
                          {currentOverBallsChrono.map((c, bIdx) => {
                            const isLatestBall = bIdx === currentOverBallsChrono.length - 1;
                            const { badgeLabel, stripClass, isWicket, isSix, isFour } =
                              getDeliveryVisual(c);
                            const haloColor = isWicket
                              ? 'bg-red-500'
                              : isSix
                                ? 'bg-violet-500'
                                : isFour
                                  ? 'bg-emerald-500'
                                  : 'bg-slate-500';
                            const latestRing = isWicket
                              ? 'ring-2 ring-red-500/75 ring-offset-1'
                              : isSix
                                ? 'ring-2 ring-violet-500/75 ring-offset-1'
                                : isFour
                                  ? 'ring-2 ring-emerald-500/75 ring-offset-1'
                                  : 'ring-2 ring-slate-900/35 ring-offset-1';

                            return (
                              <span
                                key={c.event_id || `${c.over}_${c.ball}_${bIdx}`}
                                style={{ animationDelay: `${Math.min(bIdx, 8) * 60}ms` }}
                                title={`Over ${c.over}.${c.ball}: ${c.commentary || ''}`}
                                className="relative inline-flex items-center justify-center shrink-0 animate-ball-pop"
                              >
                                {isLatestBall && (
                                  <span
                                    aria-hidden="true"
                                    className={`pointer-events-none absolute inset-0 rounded-[5px] animate-ball-halo ${haloColor}`}
                                  />
                                )}
                                <span
                                  className={`relative z-10 min-w-[26px] h-[26px] px-1.5 rounded-[5px] inline-flex items-center justify-center text-[11px] font-extrabold font-numeric ${stripClass} ${
                                    isLatestBall ? latestRing : ''
                                  }`}
                                >
                                  {badgeLabel === '•' ? (
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-500" />
                                  ) : (
                                    badgeLabel
                                  )}
                                </span>
                              </span>
                            );
                          })}

                          {Array.from({ length: remainingBalls }).map((_, emptyIdx) => (
                            <span
                              key={`rem-${emptyIdx}`}
                              aria-hidden="true"
                              className="w-[26px] h-[26px] rounded-[5px] border border-dashed border-gray-300/80 bg-white/50 inline-flex items-center justify-center shrink-0"
                            >
                              <span className="w-1 h-1 rounded-full bg-gray-300" />
                            </span>
                          ))}
                        </div>

                        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white border border-gray-200 text-[11px] font-numeric shrink-0">
                          <span className="text-gray-500 font-semibold">This Over:</span>
                          <span className="font-extrabold text-gray-950">
                            {overRuns} {overRuns === 1 ? 'Run' : 'Runs'}
                          </span>
                          {overWickets > 0 && (
                            <span className="font-extrabold text-red-600">
                              • {overWickets} Wkt
                            </span>
                          )}
                        </div>
                      </div>

                      <span className="text-[10.5px] font-bold uppercase tracking-wider text-gray-500 font-numeric shrink-0">
                        {remainingBalls === 0
                          ? 'Over Complete'
                          : `${remainingBalls} ${remainingBalls === 1 ? 'ball' : 'balls'} left`}
                      </span>
                    </div>

                    {latestComm?.commentary && (
                      <div
                        key={`latest-${latestComm.event_id || `${latestComm.over}_${latestComm.ball}`}`}
                        className="flex items-start gap-2 bg-white border border-gray-200/80 rounded-md px-3 py-2 text-xs animate-comm-in"
                      >
                        <div className="inline-flex items-center gap-1.5 shrink-0 pt-0.5">
                          <span className="font-extrabold text-red-600 font-numeric">
                            {latestComm.over}.{latestComm.ball}
                          </span>
                          {latestVisual?.isWicket ? (
                            <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9.5px] font-black uppercase tracking-wider leading-none">
                              WICKET
                            </span>
                          ) : latestVisual?.isSix ? (
                            <span className="px-1.5 py-0.5 rounded bg-violet-600 text-white text-[9.5px] font-black uppercase tracking-wider leading-none">
                              SIX
                            </span>
                          ) : latestVisual?.isFour ? (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9.5px] font-black uppercase tracking-wider leading-none">
                              FOUR
                            </span>
                          ) : null}
                        </div>
                        <p className="text-gray-700 leading-relaxed line-clamp-2">
                          {(() => {
                            const parsed = parseDeliveryCommentary(latestComm.commentary || '');
                            if (parsed.bowler && parsed.batsman) {
                              const afterComma = (latestComm.commentary || '')
                                .split(',')
                                .slice(1)
                                .join(',')
                                .trim();
                              return (
                                <>
                                  <strong className="font-bold text-gray-950">
                                    {parsed.bowler} to {parsed.batsman}
                                  </strong>
                                  {afterComma ? `, ${afterComma}` : ''}
                                </>
                              );
                            }
                            return latestComm.commentary;
                          })()}
                        </p>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* COMPACT INLINE MATCH ODDS & WIN PROBABILITY BAR               */}
        {/* ============================================================ */}
        {(() => {
          const liveOddsObj =
            streamOdds?.live_odds && !Array.isArray(streamOdds.live_odds)
              ? streamOdds.live_odds
              : null;
          const mOdds = liveOddsObj?.matchodds;
          const backA = Number(mOdds?.teama?.back || 0);
          const backB = Number(mOdds?.teamb?.back || 0);
          const backDraw = Number(mOdds?.draw?.back || 0);
          if (!mOdds || (!backA && !backB)) return null;

          const rawA = backA > 1 ? 100 / backA : 0;
          const rawB = backB > 1 ? 100 / backB : 0;
          const rawD = backDraw > 1 ? 100 / backDraw : 0;
          const sum = rawA + rawB + rawD;
          const pctA = sum > 0 ? Math.round((rawA / sum) * 100) : 0;
          const pctD = sum > 0 ? Math.round((rawD / sum) * 100) : 0;
          const pctB = sum > 0 ? Math.max(0, 100 - pctA - pctD) : 0;

          const oddsItems = [
            {
              key: 'teama',
              label: match.teama?.short_name || 'Team A',
              back: mOdds.teama?.back,
              lay: mOdds.teama?.lay,
            },
            ...(mOdds.draw && backDraw > 0
              ? [
                {
                  key: 'draw',
                  label: 'Draw',
                  back: mOdds.draw?.back,
                  lay: mOdds.draw?.lay,
                },
              ]
              : []),
            {
              key: 'teamb',
              label: match.teamb?.short_name || 'Team B',
              back: mOdds.teamb?.back,
              lay: mOdds.teamb?.lay,
            },
          ];

          return (
            <div className="bg-white border border-gray-200 rounded-md p-3.5 sm:p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-red-600 shrink-0" />
                  <span className="text-xs sm:text-sm font-extrabold text-gray-900 tracking-tight">
                    Win Probability &amp; Match Odds
                  </span>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {oddsItems.map((item) => (
                    <div
                      key={item.key}
                      className="inline-flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-md px-2 py-1 text-[11px] font-numeric"
                    >
                      <span className="font-bold text-gray-900 pr-0.5">{item.label}</span>
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-sky-50 text-sky-700 border border-sky-200/80 font-bold min-w-[30px] text-center">
                        {item.back || '—'}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-[4px] bg-rose-50 text-rose-700 border border-rose-200/80 font-bold min-w-[30px] text-center">
                        {item.lay || '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {sum > 0 && (
                <div className="space-y-1.5 pt-0.5">
                  <div className="flex items-center justify-between text-[11px] font-numeric">
                    <span className="inline-flex items-center gap-1.5 text-gray-700">
                      <span className="w-2 h-2 rounded-xs bg-blue-600 shrink-0" />
                      <span className="font-semibold">{match.teama?.short_name || 'Team A'}</span>
                      <strong className="font-extrabold text-gray-950">{pctA}%</strong>
                    </span>
                    {pctD > 0 && (
                      <span className="inline-flex items-center gap-1.5 text-gray-600">
                        <span className="w-2 h-2 rounded-xs bg-slate-300 shrink-0" />
                        <span className="font-semibold">Draw</span>
                        <strong className="font-extrabold text-gray-900">{pctD}%</strong>
                      </span>
                    )}
                    <span className="inline-flex items-center gap-1.5 text-gray-700">
                      <span className="w-2 h-2 rounded-xs bg-red-600 shrink-0" />
                      <span className="font-semibold">{match.teamb?.short_name || 'Team B'}</span>
                      <strong className="font-extrabold text-gray-950">{pctB}%</strong>
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-[4px] overflow-hidden flex gap-0.5 bg-gray-100">
                    <div style={{ width: `${pctA}%` }} className="bg-blue-600 transition-all duration-300" />
                    {pctD > 0 && (
                      <div style={{ width: `${pctD}%` }} className="bg-slate-300 transition-all duration-300" />
                    )}
                    <div style={{ width: `${pctB}%` }} className="bg-red-600 transition-all duration-300" />
                  </div>
                </div>
              )}
            </div>
          );
        })()}

        {/* ============================================================ */}
        {/* 3. SECTION NAVIGATION TABS (Consistent font-bold, zero shift) */}
        {/* ============================================================ */}
        <div className="border-b border-gray-200 bg-white sm:bg-transparent -mx-3 sm:mx-0">
          <div className="flex flex-nowrap items-center gap-5 sm:gap-8 px-3 sm:px-0 overflow-x-auto scrollbar-hide touch-pan-x text-xs sm:text-sm font-bold">
            {(
              [
                { id: 'commentary', label: 'Live & Commentary' },
                { id: 'scorecard', label: 'Scorecard' },
                { id: 'stats', label: 'Stats & Charts' },
                { id: 'playing11', label: 'Playing XI' },
                { id: 'info', label: 'Match Info' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2.5 relative whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  activeTab === tab.id
                    ? 'text-red-600 after:content-[""] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2.5px] after:bg-red-600'
                    : 'text-gray-500 hover:text-gray-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* ============================================================ */}
        {/* TAB 1: FULL SCORECARD (Batting, Bowling, FOW, Did Not Bat)   */}
        {/* ============================================================ */}
        {activeTab === 'scorecard' && (() => {
          const safeInningIdx = (activeInnings >= 0 && activeInnings < innings.length) ? activeInnings : 0;
          const currentInning = innings[safeInningIdx];
          const rawMotm = data?.man_of_the_match || (match as any)?.man_of_the_match;
          const motm = (rawMotm && !Array.isArray(rawMotm) && typeof rawMotm === 'object' && (rawMotm as any).name) ? rawMotm : null;

          return (
            <div className="space-y-4 sm:space-y-5">
              {/* Player of the Match Card (Matching Reference Design) */}
              {motm && (() => {
                const motmName = typeof motm === 'object' ? motm.name : String(motm);
                const motmNote = typeof motm === 'object' ? (motm.note || motm.stats || '') : '';
                const motmTeam = typeof motm === 'object' ? motm.team : '';
                const motmId = typeof motm === 'object' ? motm.player_id : 0;

                return (
                  <div
                    onClick={() => motmId && handleOpenPlayerStats(motmId, motmName)}
                    className="bg-white border border-gray-200 rounded-md p-3 sm:p-4 shadow-xs flex items-center gap-3.5 cursor-pointer hover:border-red-300 transition-all group"
                  >
                    <div className="w-12 h-12 rounded-md bg-slate-100 border border-gray-200 overflow-hidden flex items-center justify-center shrink-0">
                      <img
                        src={`https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(motmName)}`}
                        alt={motmName}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <span className="text-[10px] font-bold text-gray-400 uppercase tracking-wider block">
                        Player of the Match
                      </span>
                      <h4 className="text-sm font-extrabold text-blue-600 group-hover:text-red-600 transition-colors truncate">
                        {motmName} {motmTeam ? `(${motmTeam})` : ''}
                      </h4>
                      {motmNote && (
                        <p className="text-xs font-black text-gray-900 font-numeric mt-0.5">
                          {motmNote}
                        </p>
                      )}
                    </div>
                  </div>
                );
              })()}

              {innings.length > 0 && currentInning ? (
                <>
                  {/* Innings Switcher Pills */}
                  <div className="flex items-center gap-2 overflow-x-auto pb-1 scrollbar-hide">
                    {innings.map((inn, idx) => (
                      <button
                        key={idx}
                        onClick={() => setActiveInnings(idx)}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-extrabold transition-all whitespace-nowrap cursor-pointer border ${safeInningIdx === idx
                          ? 'border-red-600 text-red-600 bg-red-50/70 shadow-2xs'
                          : 'border-gray-200 text-gray-700 bg-white hover:bg-gray-50 shadow-2xs'
                          }`}
                      >
                        {inn.short_name || inn.name || `Innings ${inn.number}`}
                      </button>
                    ))}
                  </div>

                  {/* Active Inning Scorecard */}
                  <div className="space-y-4 sm:space-y-5">
                    {/* Inning Summary Header Strip */}
                    <div className="bg-gray-100/90 border border-gray-200/80 px-4 py-2.5 rounded-md flex items-center justify-between text-sm">
                      <span className="font-extrabold text-gray-900">
                        {currentInning.name || `Innings ${currentInning.number}`}
                      </span>
                      <span className="font-extrabold text-gray-950 font-numeric text-sm sm:text-base">
                        {currentInning.scores_full || currentInning.scores}
                      </span>
                    </div>

                    {/* Batting Table - Mobile-Optimized CricRocket Design */}
                    <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
                      {/* Table Header */}
                      <div className="grid grid-cols-12 gap-1 px-3.5 py-2.5 bg-gray-50/90 border-b border-gray-200 text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        <div className="col-span-6 sm:col-span-5 text-left">Batters</div>
                        <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric">
                          <span>R</span>
                          <span>B</span>
                          <span>4s</span>
                          <span>6s</span>
                          <span>SR</span>
                        </div>
                      </div>

                      {/* Batter Rows */}
                      <div className="divide-y divide-gray-100">
                        {currentInning.batsmen?.map((bat: Batsman, idx: number) => {
                          const isNotOut = !bat.how_out || bat.how_out.toLowerCase() === 'not out' || bat.how_out.toLowerCase() === 'batting';
                          return (
                            <div
                              key={idx}
                              className={`grid grid-cols-12 gap-1 px-3.5 py-2.5 items-center transition hover:bg-gray-50/80 ${isNotOut ? 'bg-emerald-50/35' : ''
                                }`}
                            >
                              {/* Batter Name & Dismissal underneath */}
                              <div className="col-span-6 sm:col-span-5 min-w-0 pr-1">
                                <button
                                  type="button"
                                  onClick={() => handleOpenPlayerStats(bat.batsman_id, bat.name)}
                                  className="text-left font-bold text-blue-600 hover:text-red-600 text-xs sm:text-sm tracking-tight truncate block w-full transition cursor-pointer"
                                >
                                  <span>{bat.name}</span>
                                  {bat.role_str && (
                                    <span className="text-[10px] text-amber-600 font-semibold ml-1">
                                      ({bat.role_str})
                                    </span>
                                  )}
                                </button>
                                <div className="text-[11px] text-gray-500 truncate mt-0.5 leading-tight">
                                  {bat.how_out || bat.dismissal || 'not out'}
                                </div>
                              </div>

                              {/* Stats: R, B, 4s, 6s, SR */}
                              <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric text-xs sm:text-sm items-center">
                                <span className="font-black text-gray-950">{bat.runs}</span>
                                <span className="text-gray-600">{bat.balls_faced}</span>
                                <span className="text-gray-600">{bat.fours}</span>
                                <span className="text-gray-600">{bat.sixes}</span>
                                <span className="text-gray-500 text-[11px] sm:text-xs">{bat.strike_rate}</span>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {/* Extras & Total */}
                      {(() => {
                        const ex = (currentInning as any).extra_runs || currentInning.extras;
                        if (!ex) return null;
                        const exText = typeof ex === 'object'
                          ? `${ex.total ?? 0} (b ${ex.byes ?? 0}, lb ${ex.legbyes ?? 0}, w ${ex.wides ?? 0}, nb ${ex.noballs ?? 0})`
                          : String(ex);
                        return (
                          <div className="px-3.5 py-2 border-t border-gray-100 bg-gray-50/60 text-xs text-gray-600 flex items-center justify-between">
                            <span className="font-bold text-gray-700">Extras</span>
                            <span className="font-numeric font-semibold text-gray-800">{exText}</span>
                          </div>
                        );
                      })()}

                      {/* Did Not Bat */}
                      {currentInning.did_not_bat && currentInning.did_not_bat.length > 0 && (
                        <div className="px-3.5 py-2.5 border-t border-gray-100 bg-gray-50/80 text-xs flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-gray-700 uppercase tracking-wider text-[11px] mr-1">
                            Did not bat:
                          </span>
                          {currentInning.did_not_bat.map((item: any, pIdx: number) => {
                            const pName = typeof item === 'object' && item !== null ? item.name : String(item);
                            const pId = typeof item === 'object' && item !== null ? (item.player_id || 0) : 0;
                            return (
                              <button
                                key={pIdx}
                                type="button"
                                onClick={() => handleOpenPlayerStats(pId, pName)}
                                className="px-2 py-0.5 rounded-md bg-white border border-gray-200 text-blue-600 hover:text-red-600 hover:border-red-300 font-medium transition cursor-pointer"
                              >
                                {pName}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Bowling Table - Mobile-Optimized CricRocket Design */}
                    <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
                      {/* Table Header */}
                      <div className="grid grid-cols-12 gap-1 px-3.5 py-2.5 bg-gray-50/90 border-b border-gray-200 text-[11px] font-bold text-gray-500 uppercase tracking-wider">
                        <div className="col-span-6 sm:col-span-5 text-left">Bowlers</div>
                        <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric">
                          <span>O</span>
                          <span>M</span>
                          <span>R</span>
                          <span>W</span>
                          <span>ECO</span>
                        </div>
                      </div>

                      {/* Bowler Rows */}
                      <div className="divide-y divide-gray-100">
                        {currentInning.bowlers?.map((bowl: Bowler, idx: number) => (
                          <div
                            key={idx}
                            className="grid grid-cols-12 gap-1 px-3.5 py-2.5 items-center transition hover:bg-gray-50/80"
                          >
                            <div className="col-span-6 sm:col-span-5 min-w-0 pr-1">
                              <button
                                type="button"
                                onClick={() => handleOpenPlayerStats(bowl.bowler_id, bowl.name)}
                                className="text-left font-bold text-blue-600 hover:text-red-600 text-xs sm:text-sm tracking-tight truncate block w-full transition cursor-pointer"
                              >
                                {bowl.name}
                              </button>
                            </div>
                            <div className="col-span-6 sm:col-span-7 grid grid-cols-5 text-right font-numeric text-xs sm:text-sm items-center">
                              <span className="text-gray-800">{bowl.overs}</span>
                              <span className="text-gray-600">{bowl.maidens}</span>
                              <span className="text-gray-600">{bowl.runs_conceded}</span>
                              <span className="font-black text-red-600">{bowl.wickets}</span>
                              <span className="text-gray-500 text-[11px] sm:text-xs">{bowl.econ}</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* ============================================================ */}
                    {/* FALL OF WICKETS SECTION (Simple & Clean)                     */}
                    {/* ============================================================ */}
                    {currentInning.fows && currentInning.fows.length > 0 && (
                      <div className="bg-white border border-gray-200 rounded-md p-4 sm:p-5 shadow-xs">
                        <div className="flex items-center justify-between pb-3 mb-3 border-b border-gray-100">
                          <h4 className="font-extrabold text-xs text-gray-900 uppercase tracking-wider">
                            Fall of Wickets
                          </h4>
                          <span className="text-[11px] text-gray-500 font-semibold font-numeric">
                            {currentInning.fows.length} {currentInning.fows.length === 1 ? 'Wicket' : 'Wickets'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
                          {currentInning.fows.map((fow: FallOfWicket, idx: number) => {
                            const wktNum = fow.wkt_nbr || fow.number || idx + 1;
                            const scoreVal = fow.score_at_dismissal ?? fow.score ?? 0;
                            const ovVal = fow.overs_at_dismissal || fow.overs;

                            return (
                              <div
                                key={idx}
                                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-gray-50 hover:bg-gray-100/90 border border-gray-200/80 transition-colors text-xs"
                              >
                                <span className="font-black text-gray-950 font-numeric text-xs sm:text-sm">
                                  {scoreVal}-{wktNum}
                                </span>
                                <span className="text-gray-300 font-light select-none">|</span>
                                <button
                                  type="button"
                                  onClick={() => handleOpenPlayerStats(fow.batsman_id || 0, fow.name)}
                                  className="font-bold text-gray-800 hover:text-red-600 transition cursor-pointer text-left"
                                >
                                  {fow.name}
                                </button>
                                {ovVal && (
                                  <span className="text-gray-500 font-numeric text-[11px]">
                                    ({ovVal} ov)
                                  </span>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </>
              ) : (
                <div className="bg-white border border-gray-200 rounded-md p-10 text-center text-gray-500">
                  Scorecard is not yet available for this fixture. Check back once the match begins.
                </div>
              )}
            </div>
          );
        })()}

        {/* ============================================================ */}
        {/* TAB 2: ONE-LINE COMMENTARY TIMELINE                          */}
        {/* ============================================================ */}
        {activeTab === 'commentary' && (
          <div className="bg-white border border-gray-200/90 rounded-md shadow-xs overflow-hidden">
            {/* Header & Filter Controls */}
            <div className="p-3.5 sm:p-5 border-b border-gray-100 bg-gradient-to-r from-gray-50/70 via-white to-gray-50/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-md bg-red-50 flex items-center justify-center border border-red-100 shrink-0">
                    <Activity className="w-4 h-4 text-red-600" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-black text-gray-950 tracking-tight flex items-center gap-2">
                      <span>Ball-by-Ball <span className="text-red-600">Commentary</span></span>
                      {isLive && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase text-red-600 bg-red-50 border border-red-200 flex items-center gap-1">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-600 animate-pulse" /> LIVE
                        </span>
                      )}
                    </h3>
                    <p className="text-xs text-gray-500 font-medium mt-0.5">
                      Live ball-by-ball updates, milestones and key event highlights
                    </p>
                  </div>
                </div>
              </div>

              {/* Modern Commentary Filters (Single-Row Scrollable on Narrow Mobile) */}
              <div className="flex flex-nowrap items-center gap-1 w-full sm:w-auto overflow-x-auto scrollbar-hide touch-pan-x bg-gray-100/90 p-1 rounded-md border border-gray-200/70">
                <button
                  type="button"
                  onClick={() => setCommentaryFilter('all')}
                  className={`flex-1 sm:flex-initial justify-center px-2.5 sm:px-3 py-1.5 rounded-[4px] text-xs font-bold cursor-pointer transition whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 ${commentaryFilter === 'all'
                    ? 'bg-gray-900 text-white shadow-xs'
                    : 'text-gray-600 hover:text-gray-950 hover:bg-white/60'
                    }`}
                >
                  <span>All Balls</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold font-numeric ${commentaryFilter === 'all' ? 'bg-gray-800 text-gray-200' : 'bg-gray-200/80 text-gray-600'
                    }`}>
                    {allCommentaries.length}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setCommentaryFilter('wickets')}
                  className={`flex-1 sm:flex-initial justify-center px-2.5 sm:px-3 py-1.5 rounded-[4px] text-xs font-bold cursor-pointer transition whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 ${commentaryFilter === 'wickets'
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'text-gray-600 hover:text-red-600 hover:bg-white/60'
                    }`}
                >
                  <span>Wickets</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold font-numeric ${commentaryFilter === 'wickets' ? 'bg-red-700 text-white' : 'bg-red-100 text-red-700'
                    }`}>
                    {wicketsCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setCommentaryFilter('boundaries')}
                  className={`flex-1 sm:flex-initial justify-center px-2.5 sm:px-3 py-1.5 rounded-[4px] text-xs font-bold cursor-pointer transition whitespace-nowrap inline-flex items-center gap-1.5 shrink-0 ${commentaryFilter === 'boundaries'
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-gray-600 hover:text-emerald-700 hover:bg-white/60'
                    }`}
                >
                  <span>Boundaries</span>
                  <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-extrabold font-numeric ${commentaryFilter === 'boundaries' ? 'bg-emerald-700 text-white' : 'bg-emerald-100 text-emerald-800'
                    }`}>
                    {boundariesCount}
                  </span>
                </button>
              </div>
            </div>

            {/* Per-Inning Commentary Selector (uses Match Innings Commentary API) */}
            {innings.length > 0 && (
              <div className="px-3.5 sm:px-4 py-2.5 bg-gray-50/70 border-b border-gray-100 flex flex-nowrap items-center gap-1.5 overflow-x-auto scrollbar-hide touch-pan-x">
                <span className="text-[10.5px] font-bold text-gray-500 uppercase tracking-wider mr-1 shrink-0">
                  Innings:
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedCommInning(null)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${selectedCommInning === null
                    ? 'bg-red-600 text-white'
                    : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-100'
                    }`}
                >
                  Latest Feed
                </button>
                {innings.map((inn, idx) => {
                  const innNum = Number(inn.number || idx + 1);
                  const active = selectedCommInning === innNum;
                  return (
                    <button
                      key={innNum}
                      type="button"
                      onClick={() => setSelectedCommInning(innNum)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-bold transition whitespace-nowrap cursor-pointer ${active
                        ? 'bg-red-600 text-white'
                        : 'bg-white border border-gray-200 text-gray-700 hover:bg-gray-100'
                        }`}
                    >
                      {inn.name || `Innings ${innNum}`}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Modern Commentary Feed */}
            {loadingInningComm ? (
              <div className="p-6 space-y-3 animate-pulse">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-12 bg-gray-100 rounded-lg" />
                ))}
              </div>
            ) : filteredCommentaries.length > 0 ? (
              <div className="divide-y divide-gray-100">
                {filteredCommentaries.map((comm, idx) => {
                  const isOverSummary = isOverSummaryEvent(comm);

                  if (isOverSummary) {
                    return (
                      <div
                        key={comm.event_id || idx}
                        className="my-2 mx-3 sm:mx-5 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 text-white rounded-md px-4 py-3 shadow-xs border border-slate-700/60 flex flex-wrap items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                          <span className="font-black text-xs sm:text-sm tracking-wider uppercase text-white">
                            {comm.commentary || `End of Over ${comm.over}`}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {comm.score && (
                            <span className="bg-slate-800 text-emerald-400 font-numeric font-bold text-xs px-2.5 py-0.5 rounded-full border border-slate-700">
                              {comm.score}
                            </span>
                          )}
                          <span className="bg-red-600 text-white text-[10.5px] font-black uppercase tracking-wider px-2 py-0.5 rounded">
                            Over {comm.over}
                          </span>
                        </div>
                      </div>
                    );
                  }

                  const { isWicket, isSix, isFour, badgeLabel, feedClass } = getDeliveryVisual(comm);
                  const parsed = parseDeliveryCommentary(comm.commentary || comm.text || '');

                  return (
                    <div
                      key={comm.event_id || idx}
                      className={`px-3.5 sm:px-5 py-3.5 transition-colors flex items-start gap-3 sm:gap-4 ${isWicket
                        ? 'bg-red-50/35 border-l-4 border-l-red-600'
                        : isSix
                          ? 'bg-purple-50/25 border-l-4 border-l-purple-600'
                          : isFour
                            ? 'bg-emerald-50/25 border-l-4 border-l-emerald-600'
                            : 'bg-white hover:bg-slate-50/80 border-l-4 border-l-transparent'
                        }`}
                    >
                      {/* Left compact over + ball circle badge */}
                      <div className="shrink-0 flex items-center gap-2 pt-0.5">
                        <span className="font-numeric font-black text-xs sm:text-sm text-gray-500 w-8 sm:w-9 text-left">
                          {comm.over}.{comm.ball}
                        </span>
                        <span
                          className={`w-7 h-7 sm:w-8 sm:h-8 rounded-full flex items-center justify-center font-black text-xs shrink-0 transition-transform ${feedClass}`}
                        >
                          {badgeLabel}
                        </span>
                      </div>

                      {/* Main commentary content - wide readable area */}
                      <div className="flex-1 min-w-0 pr-1">
                        {/* Delivery headline: Bowler to Batsman + Event Badge */}
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          {parsed.bowler && parsed.batsman ? (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-extrabold text-gray-950 text-xs sm:text-sm tracking-tight">
                                {parsed.bowler}
                              </span>
                              <span className="text-gray-400 text-xs font-semibold">to</span>
                              <span className="font-extrabold text-gray-950 text-xs sm:text-sm tracking-tight">
                                {parsed.batsman}
                              </span>
                            </div>
                          ) : null}

                          {/* Event / Outcome pill */}
                          {isWicket ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-red-600 text-white shadow-2xs">
                              WICKET
                            </span>
                          ) : isSix ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-purple-600 text-white shadow-2xs">
                              SIX (6 RUNS)
                            </span>
                          ) : isFour ? (
                            <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider bg-emerald-600 text-white shadow-2xs">
                              FOUR (4 RUNS)
                            </span>
                          ) : parsed.outcome ? (
                            <span className="px-1.5 py-0.2 rounded text-[10px] font-bold text-gray-600 bg-gray-100 border border-gray-200">
                              {parsed.outcome}
                            </span>
                          ) : null}
                        </div>

                        {/* Narrative description text */}
                        <p
                          className={`text-xs sm:text-sm leading-relaxed ${isWicket
                            ? 'font-semibold text-gray-950'
                            : isSix
                              ? 'font-medium text-purple-950'
                              : isFour
                                ? 'font-medium text-emerald-950'
                                : 'text-gray-700 font-normal'
                            }`}
                        >
                          {parsed.description || comm.commentary || comm.text || 'Ball in progress'}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="py-14 text-center text-gray-500 text-sm">
                <Activity className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                <p className="font-semibold text-gray-700">No commentary items found for this filter.</p>
                <p className="text-xs text-gray-400 mt-1">Live updates will stream ball-by-ball once match action begins.</p>
              </div>
            )}
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB: STATS & CHARTS (Manhattan, Venue Stats & Wagon Wheel)  */}
        {/* ============================================================ */}
        {activeTab === 'stats' && matchId && (
          <MatchStatsChartsPanel matchId={matchId} innings={innings} />
        )}

        {/* ============================================================ */}
        {/* TAB 3: PLAYING XI SQUADS                                     */}
        {/* ============================================================ */}
        {activeTab === 'playing11' && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Team A Playing XI */}
              <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
                <div className="px-4 py-3 bg-gray-50/80 border-b border-gray-200 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <TeamFlag
                      teamName={match.teama?.name}
                      shortName={match.teama?.short_name}
                      logoUrl={match.teama?.logo_url}
                      size="md"
                    />
                    <div>
                      <h4 className="font-extrabold text-sm text-gray-900">{match.teama?.name}</h4>
                      <span className="text-[10px] text-gray-500 uppercase tracking-wider font-bold">
                        Playing XI ({teamAPlaying11.length > 0 ? teamAPlaying11.length : teamASquads.slice(0, 11).length})
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] text-red-600 font-semibold">Click to view stats</span>
                </div>

                <div className="p-3 divide-y divide-gray-100">
                  {(teamAPlaying11.length > 0 ? teamAPlaying11 : teamASquads.slice(0, 11)).map(
                    (player, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleOpenPlayerStats(player.player_id, player.name)}
                        className="w-full py-2.5 px-3 flex items-center justify-between hover:bg-red-50/40 rounded-lg transition cursor-pointer text-left group"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-5 text-center text-xs font-mono font-bold text-gray-400">
                            {idx + 1}
                          </span>
                          <span className="text-xs sm:text-sm font-bold text-gray-900 group-hover:text-red-600 transition flex items-center gap-1.5">
                            {player.name}
                            <ExternalLink className="w-3 h-3 text-gray-400 group-hover:text-red-600 opacity-0 group-hover:opacity-100 transition" />
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {player.is_captain && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                              (C)
                            </span>
                          )}
                          {player.is_keeper && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
                              (WK)
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-gray-100 text-gray-700 capitalize">
                            {player.role === 'bat'
                              ? 'Batsman'
                              : player.role === 'bowl'
                                ? 'Bowler'
                                : player.role === 'all'
                                  ? 'All-Rounder'
                                  : player.role === 'wk'
                                    ? 'Wicket-Keeper'
                                    : player.role || 'Player'}
                          </span>
                        </div>
                      </button>
                    )
                  )}
                </div>

                {/* Team A Bench / Substitutes */}
                {teamABench.length > 0 && (
                  <div className="px-4 py-3 bg-gray-50/80 border-t border-gray-200">
                    <span className="text-[11px] font-bold text-gray-600 uppercase tracking-wider block mb-1.5">
                      Bench / Reserves:
                    </span>
                    <p className="text-xs text-gray-500 leading-relaxed">
                      {teamABench.map((p) => p.name).join(', ')}
                    </p>
                  </div>
                )}
              </div>

              {/* Team B Playing XI */}
              <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
                <div className="px-4 py-3 bg-gray-50/80 border-b border-gray-200 flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <TeamFlag
                      teamName={match.teamb?.name}
                      shortName={match.teamb?.short_name}
                      logoUrl={match.teamb?.logo_url}
                      size="md"
                    />
                    <div>
                      <h4 className="font-extrabold text-sm text-gray-900">{match.teamb?.name}</h4>
                      <span className="text-[10px] text-gray-500 uppercase tracking-wider font-bold">
                        Playing XI ({teamBPlaying11.length > 0 ? teamBPlaying11.length : teamBSquads.slice(0, 11).length})
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] text-red-600 font-semibold">Click to view stats</span>
                </div>

                <div className="p-3 divide-y divide-gray-100">
                  {(teamBPlaying11.length > 0 ? teamBPlaying11 : teamBSquads.slice(0, 11)).map(
                    (player, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleOpenPlayerStats(player.player_id, player.name)}
                        className="w-full py-2.5 px-3 flex items-center justify-between hover:bg-red-50/40 rounded-lg transition cursor-pointer text-left group"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="w-5 text-center text-xs font-mono font-bold text-gray-400">
                            {idx + 1}
                          </span>
                          <span className="text-xs sm:text-sm font-bold text-gray-900 group-hover:text-red-600 transition flex items-center gap-1.5">
                            {player.name}
                            <ExternalLink className="w-3 h-3 text-gray-400 group-hover:text-red-600 opacity-0 group-hover:opacity-100 transition" />
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          {player.is_captain && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
                              (C)
                            </span>
                          )}
                          {player.is_keeper && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-slate-100 text-slate-800 border border-slate-200">
                              (WK)
                            </span>
                          )}
                          <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-gray-100 text-gray-700 capitalize">
                            {player.role === 'bat'
                              ? 'Batsman'
                              : player.role === 'bowl'
                                ? 'Bowler'
                                : player.role === 'all'
                                  ? 'All-Rounder'
                                  : player.role === 'wk'
                                    ? 'Wicket-Keeper'
                                    : player.role || 'Player'}
                          </span>
                        </div>
                      </button>
                    )
                  )}
                </div>

                {/* Team B Bench / Substitutes */}
                {teamBBench.length > 0 && (
                  <div className="px-4 py-3 bg-gray-50/80 border-t border-gray-200">
                    <span className="text-[11px] font-bold text-gray-600 uppercase tracking-wider block mb-1.5">
                      Bench / Reserves:
                    </span>
                    <p className="text-xs text-gray-500 leading-relaxed">
                      {teamBBench.map((p) => p.name).join(', ')}
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ============================================================ */}
        {/* TAB 4: MATCH INFORMATION                                     */}
        {/* ============================================================ */}
        {activeTab === 'info' && (
          <div className="bg-white border border-gray-200 rounded-md p-6 shadow-xs space-y-4">
            <h3 className="font-extrabold text-base text-gray-900 border-b border-gray-100 pb-3">
              Match Information
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="bg-gray-50 border border-gray-200 p-3.5 rounded-md">
                <span className="text-gray-500 block mb-1 font-bold uppercase text-[10px]">
                  Series / Tournament
                </span>
                <span className="text-gray-900 font-bold text-sm">
                  {match.competition?.title || 'Bilateral Series'}
                </span>
              </div>

              <div className="bg-gray-50 border border-gray-200 p-3.5 rounded-md">
                <span className="text-gray-500 block mb-1 font-bold uppercase text-[10px]">
                  Match Format
                </span>
                <span className="text-gray-900 font-bold text-sm">
                  {match.format_str || 'Cricket Match'}
                </span>
              </div>

              <div className="bg-gray-50 border border-gray-200 p-3.5 rounded-md">
                <span className="text-gray-500 block mb-1 font-bold uppercase text-[10px]">
                  Venue & City
                </span>
                <span className="text-gray-900 font-bold text-sm">
                  {match.venue?.name || 'Cricket Ground'}, {match.venue?.location || match.venue?.country || ''}
                </span>
              </div>

              <div className="bg-gray-50 border border-gray-200 p-3.5 rounded-md">
                <span className="text-gray-500 block mb-1 font-bold uppercase text-[10px]">
                  Toss Result
                </span>
                <span className="text-gray-900 font-bold text-sm">
                  {match.toss?.text || 'Toss has not taken place yet'}
                </span>
              </div>

              <div className="bg-gray-50 border border-gray-200 p-3.5 rounded-md">
                <span className="text-gray-500 block mb-1 font-bold uppercase text-[10px]">
                  Umpires
                </span>
                <span className="text-gray-900 font-bold text-sm">
                  {match.umpires || 'To be announced'}
                </span>
              </div>

              <div className="bg-gray-50 border border-gray-200 p-3.5 rounded-md">
                <span className="text-gray-500 block mb-1 font-bold uppercase text-[10px]">
                  Match Referee
                </span>
                <span className="text-gray-900 font-bold text-sm">
                  {match.referee || 'ICC Match Referee'}
                </span>
              </div>

              {man_of_the_match && !Array.isArray(man_of_the_match) && typeof man_of_the_match === 'object' && (man_of_the_match as any).name && (
                <div className="sm:col-span-2 bg-gradient-to-r from-amber-50 to-amber-100/40 border border-amber-200/90 p-4 rounded-md flex items-center justify-between">
                  <div>
                    <span className="text-amber-800 block mb-0.5 font-extrabold uppercase text-[10px] tracking-wider">
                      Player of the Match
                    </span>
                    <button
                      type="button"
                      onClick={() => handleOpenPlayerStats(man_of_the_match.player_id || 0, man_of_the_match.name)}
                      className="text-gray-900 font-extrabold text-base hover:text-red-600 hover:underline cursor-pointer"
                    >
                      {man_of_the_match.name}
                    </button>
                    {man_of_the_match.note && (
                      <span className="text-xs text-gray-600 ml-2 font-medium">({man_of_the_match.note})</span>
                    )}
                  </div>
                  <Trophy className="w-8 h-8 text-amber-500" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* ============================================================ */}
      {/* 4. PLAYER CAREER STATISTICS MODAL                            */}
      {/* ============================================================ */}
      <PlayerStatsModal
        isOpen={Boolean(selectedPlayer)}
        onClose={() => setSelectedPlayer(null)}
        playerId={selectedPlayer?.id}
        playerName={selectedPlayer?.name}
      />
    </div>
  );
}