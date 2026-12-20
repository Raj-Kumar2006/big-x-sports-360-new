import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calendar, RefreshCw, Search, X } from '../components/common/icons';
import {
  getAllMatches,
  getLiveMatches,
  getStoredLiveMatchSummary,
  subscribeToLiveMatchSummary,
} from '../services/cricketApi';
import { subscribeToLiveMatchesStream } from '../services/liveStreamService';
import MatchScoreCard, {
  buildCompactHeaderParts,
  formatIndianDateTime,
} from '../components/common/MatchScoreCard';
import PageHeroHeader from '../components/common/PageHeroHeader';
import FilterTabsBar from '../components/common/FilterTabsBar';
import {
  isRecentResultMatch,
  parseMatchTimestampSec,
  sortMatchesForFront,
} from '../lib/matchOrdering';

type FixturesFilter = 'all' | 'live' | 'upcoming' | 'completed';
type FormatFilter = 'all' | 't20' | 'odi' | 'test';

const STATUS_TABS: Array<{ id: FixturesFilter; label: string; dot?: boolean }> = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live', dot: true },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Completed' },
];

const FORMAT_OPTIONS: Array<{ id: FormatFilter; label: string }> = [
  { id: 'all', label: 'All Formats' },
  { id: 't20', label: 'T20' },
  { id: 'odi', label: 'ODI' },
  { id: 'test', label: 'Test' },
];

const MATCH_GRID_CLASS = 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4';

function extractMatchItems(payload: unknown): any[] {
  if (Array.isArray(payload)) return payload;
  if (
    payload &&
    typeof payload === 'object' &&
    Array.isArray((payload as { items?: unknown }).items)
  ) {
    return (payload as { items: any[] }).items;
  }
  return [];
}

function mapRawMatchToCard(m: any) {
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
    result_text: resolvedStatus === 2 ? resolvedNote || resolvedEq || '' : '',
    status_subtext: resolvedStatus === 3 ? resolvedNote || 'In Progress' : '',
    upcoming_date: istTiming.relativeDate || istTiming.date,
    upcoming_time: istTiming.time,
    upcoming_full: istTiming.fullIst,
    has_points_table: true,
  };
}

function dedupeAndMapMatches(items: any[]) {
  const uniqueItems: any[] = [];
  const seenIds = new Set<number>();
  for (const m of items) {
    const id = Number(m?.match_id || 0);
    if (id > 0 && !seenIds.has(id)) {
      seenIds.add(id);
      uniqueItems.push(mapRawMatchToCard(m));
    }
  }
  return uniqueItems;
}

function matchesFormatFilter(match: any, formatFilter: FormatFilter): boolean {
  if (formatFilter === 'all') return true;
  const fmt = `${match.format_str || ''} ${match.title || ''}`.toLowerCase();
  if (formatFilter === 't20') {
    return /\bt20|ipl|bbl|wbbl|psl|cpl|ilt20|sa20|mlc|bpl|lpl|wpl|hundred\b/.test(fmt);
  }
  if (formatFilter === 'odi') return /\bodi|one[- ]day|list[- ]?a\b/.test(fmt);
  if (formatFilter === 'test') {
    return /\btest|first[- ]?class|ranji|duleep|wtc|ashes\b/.test(fmt);
  }
  return true;
}

function getSeriesLabel(match: any): string {
  if (typeof match.header_sub === 'string' && match.header_sub.trim()) {
    return match.header_sub.trim();
  }
  if (typeof match.competition === 'string') return match.competition.trim();
  return match.competition?.title || '';
}

function groupByDate(list: any[]): Array<{ label: string; matches: any[] }> {
  const groups = new Map<string, any[]>();
  for (const m of list) {
    const key = (m.upcoming_date || 'Scheduled').trim();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  return Array.from(groups.entries()).map(([label, matches]) => ({
    label,
    matches,
  }));
}

function SectionHeading({
  title,
  tone,
}: {
  title: string;
  tone: 'live' | 'recent' | 'upcoming' | 'earlier';
}) {
  const barClass =
    tone === 'live'
      ? 'bg-[#0f7b3f]'
      : tone === 'recent'
        ? 'bg-slate-900'
        : tone === 'upcoming'
          ? 'bg-[#1e40af]'
          : 'bg-gray-400';

  return (
    <div className="flex items-center gap-2.5 pb-2 border-b border-gray-200">
      <span className={`w-1 h-4 rounded-full shrink-0 ${barClass}`} aria-hidden="true" />
      {tone === 'live' && (
        <span className="relative flex h-2 w-2 shrink-0" aria-hidden="true">
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#0f7b3f] opacity-75" />
          <span className="relative inline-flex rounded-full h-2 w-2 bg-[#0f7b3f]" />
        </span>
      )}
      <h2 className="text-sm sm:text-[15px] font-extrabold text-gray-950 tracking-tight truncate">
        {title}
      </h2>
    </div>
  );
}

export default function AllFixturesPage() {
  const [matches, setMatches] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<FixturesFilter>('all');
  const [formatFilter, setFormatFilter] = useState<FormatFilter>('all');
  const [activeSeries, setActiveSeries] = useState<string>('All Series');
  const [searchQuery, setSearchQuery] = useState('');
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  // Advance clock every 60s so results automatically move behind Upcoming after 12h
  useEffect(() => {
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  const mergeLiveIntoList = useCallback((prev: any[], mappedLive: any[]) => {
    if (prev.length === 0) return mappedLive;
    const liveMap = new Map(mappedLive.map((item) => [Number(item.match_id), item]));
    const seen = new Set<number>();
    const merged = prev.map((existing) => {
      const id = Number(existing.match_id);
      seen.add(id);
      const fresh = liveMap.get(id);
      if (!fresh) return existing;
      if ((existing.status === 2 || existing.status === 4) && fresh.status === 3) {
        return existing;
      }
      return {
        ...existing,
        ...fresh,
        timestamp_end: fresh.timestamp_end || existing.timestamp_end || 0,
      };
    });
    for (const fresh of mappedLive) {
      if (!seen.has(Number(fresh.match_id))) {
        merged.push(fresh);
      }
    }
    return merged;
  }, []);

  const handleManualRefresh = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const [allRes, liveRes] = await Promise.allSettled([
        getAllMatches(),
        getLiveMatches(true),
      ]);
      const allItems =
        allRes.status === 'fulfilled' ? extractMatchItems(allRes.value) : [];
      const liveItems =
        liveRes.status === 'fulfilled' ? extractMatchItems(liveRes.value) : [];

      if (allItems.length > 0) {
        let next = dedupeAndMapMatches(allItems);
        if (liveItems.length > 0) {
          next = mergeLiveIntoList(next, dedupeAndMapMatches(liveItems));
        }
        setMatches(next);
      } else if (liveItems.length > 0) {
        const mappedLive = dedupeAndMapMatches(liveItems);
        setMatches((prev) => mergeLiveIntoList(prev, mappedLive));
      }
      setNowSec(Math.floor(Date.now() / 1000));
    } finally {
      setRefreshing(false);
    }
  }, [refreshing, mergeLiveIntoList]);

  useEffect(() => {
    let active = true;

    const loadAll = async () => {
      try {
        const res = await getAllMatches();
        if (!active) return;
        setMatches(dedupeAndMapMatches(extractMatchItems(res)));
      } catch {
        if (active) setMatches([]);
      } finally {
        if (active) setLoading(false);
      }
    };

    const refreshLive = async () => {
      try {
        const liveRes = await getLiveMatches();
        const liveItems = extractMatchItems(liveRes);
        if (!active || liveItems.length === 0) return;
        const mappedLive = dedupeAndMapMatches(liveItems);
        setMatches((prev) => mergeLiveIntoList(prev, mappedLive));
      } catch {
        // Keep currently loaded matches if live refresh fails
      }
    };

    loadAll();

    const applyPatch = (patch: {
      match_id: number;
      status: number;
      teama_scores_full?: string;
      teamb_scores_full?: string;
      status_note?: string;
      equation?: string;
      timestamp_end?: number;
    }) => {
      setMatches((prev) => {
        let changed = false;
        const currentSec = Math.floor(Date.now() / 1000);
        const next = prev.map((item) => {
          if (Number(item.match_id) !== Number(patch.match_id)) return item;
          if ((item.status === 2 || item.status === 4) && patch.status === 3) {
            return item;
          }
          const resolvedStatus = patch.status || item.status;
          const nextA = patch.teama_scores_full || item.teama?.scores_full || '';
          const nextB = patch.teamb_scores_full || item.teamb?.scores_full || '';
          const note = patch.status_note || '';
          const eq = patch.equation || '';
          const nextResult =
            resolvedStatus === 2 ? note || eq || item.result_text || '' : '';
          const nextSub =
            resolvedStatus === 3 ? note || item.status_subtext || 'In Progress' : '';
          const incomingEnd = Number(patch.timestamp_end || 0);
          const nextEndTs =
            resolvedStatus === 2
              ? incomingEnd || item.timestamp_end || (item.status === 3 ? currentSec : 0)
              : item.timestamp_end || 0;

          if (
            item.status === resolvedStatus &&
            item.teama?.scores_full === nextA &&
            item.teamb?.scores_full === nextB &&
            item.result_text === nextResult &&
            item.status_subtext === nextSub &&
            Number(item.timestamp_end || 0) === Number(nextEndTs || 0)
          ) {
            return item;
          }
          changed = true;
          return {
            ...item,
            status: resolvedStatus,
            status_label: resolvedStatus === 3 ? 'LIVE' : '',
            is_live: resolvedStatus === 3,
            is_upcoming: resolvedStatus === 1,
            result_text: nextResult,
            status_subtext: nextSub,
            timestamp_end: nextEndTs,
            teama: { ...item.teama, scores_full: nextA },
            teamb: { ...item.teamb, scores_full: nextB },
          };
        });
        return changed ? next : prev;
      });
    };

    const unsubSummary = subscribeToLiveMatchSummary((summary) => {
      applyPatch({
        match_id: Number(summary.match_id),
        status: Number(summary.status),
        teama_scores_full: summary.teama_scores_full,
        teamb_scores_full: summary.teamb_scores_full,
        status_note: summary.status_note,
        equation: summary.equation,
      });
    });

    const unsubStream = subscribeToLiveMatchesStream((items) => {
      if (!active || !Array.isArray(items) || items.length === 0) return;
      for (const m of items) {
        if (!m?.match_id) continue;
        applyPatch({
          match_id: Number(m.match_id),
          status: Number(m.status),
          teama_scores_full: m.teama?.scores_full || m.teama?.scores || '',
          teamb_scores_full: m.teamb?.scores_full || m.teamb?.scores || '',
          status_note: m.status_note || '',
          equation: m.equation || '',
          timestamp_end: parseMatchTimestampSec(
            m.timestamp_end,
            m.date_end_ist,
            m.date_end
          ),
        });
      }
    });

    const pollInterval = setInterval(refreshLive, 15_000);

    return () => {
      active = false;
      clearInterval(pollInterval);
      unsubSummary();
      unsubStream();
    };
  }, [mergeLiveIntoList]);

  const sortedMatches = useMemo(
    () => sortMatchesForFront(matches, nowSec),
    [matches, nowSec]
  );

  const scopedMatches = useMemo(() => {
    return sortedMatches.filter((m) => {
      if (filter === 'live' && !(m.is_live || m.status === 3)) return false;
      if (filter === 'upcoming' && !(m.is_upcoming || m.status === 1)) return false;
      if (filter === 'completed' && m.status !== 2) return false;
      if (!matchesFormatFilter(m, formatFilter)) return false;
      return true;
    });
  }, [sortedMatches, filter, formatFilter]);

  const seriesCategories = useMemo(() => {
    const seen = new Map<string, string>();
    for (const m of scopedMatches) {
      const label = getSeriesLabel(m);
      if (!label) continue;
      const key = label.toLowerCase();
      if (!seen.has(key)) seen.set(key, label);
    }
    const items = Array.from(seen.values()).slice(0, 16);
    return items.length > 1 ? ['All Series', ...items] : ['All Series'];
  }, [scopedMatches]);

  const effectiveSeries = useMemo(
    () =>
      seriesCategories.find((s) => s.toLowerCase() === activeSeries.toLowerCase()) ||
      'All Series',
    [seriesCategories, activeSeries]
  );

  const filteredList = useMemo(() => {
    const tokens = searchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);

    return scopedMatches.filter((m) => {
      if (effectiveSeries !== 'All Series') {
        if (getSeriesLabel(m).toLowerCase() !== effectiveSeries.toLowerCase()) {
          return false;
        }
      }

      if (tokens.length > 0) {
        const compText =
          typeof m.competition === 'string'
            ? m.competition
            : m.competition?.title || '';
        const haystack = [
          m.title || '',
          compText,
          getSeriesLabel(m),
          m.venue_name || '',
          m.teama?.name || '',
          m.teama?.short_name || '',
          m.teamb?.name || '',
          m.teamb?.short_name || '',
        ]
          .join(' ')
          .toLowerCase();
        return tokens.every((tok) => haystack.includes(tok));
      }

      return true;
    });
  }, [scopedMatches, effectiveSeries, searchQuery]);

  const sections = useMemo(() => {
    const live: any[] = [];
    const recentResults: any[] = [];
    const upcoming: any[] = [];
    const earlierResults: any[] = [];

    for (const m of filteredList) {
      if (m.is_live || m.status === 3) {
        live.push(m);
      } else if (isRecentResultMatch(m, nowSec)) {
        recentResults.push(m);
      } else if (m.is_upcoming || m.status === 1) {
        upcoming.push(m);
      } else {
        earlierResults.push(m);
      }
    }

    return { live, recentResults, upcoming, earlierResults };
  }, [filteredList, nowSec]);

  const upcomingDateGroups = useMemo(
    () => groupByDate(sections.upcoming),
    [sections.upcoming]
  );

  const hasActiveFilter =
    filter !== 'all' ||
    formatFilter !== 'all' ||
    effectiveSeries !== 'All Series' ||
    searchQuery.trim().length > 0;

  const resetFilters = () => {
    setFilter('all');
    setFormatFilter('all');
    setActiveSeries('All Series');
    setSearchQuery('');
  };

  const showGroupedSections = filter === 'all' && searchQuery.trim().length === 0;
  const showUpcomingByDate = filter === 'upcoming' && searchQuery.trim().length === 0;

  return (
    <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-5">
        <PageHeroHeader
          badge="Fixtures"
          title="All Matches"
          accentWord="& Fixtures"
          subtitle="Live scores, results and upcoming schedule (IST)."
          rightSlot={
            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search team, series or venue"
                  aria-label="Search matches"
                  className="w-full pl-10 pr-8 py-2.5 rounded-md bg-white/10 border border-white/15 focus:border-red-400 focus:bg-slate-900/90 text-[16px] sm:text-sm text-white placeholder:text-slate-400 outline-none transition"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={handleManualRefresh}
                disabled={refreshing}
                aria-label="Refresh fixtures"
                title="Refresh scores"
                className="h-[42px] w-[42px] rounded-md bg-white/10 hover:bg-white/15 border border-white/15 text-slate-200 hover:text-white flex items-center justify-center shrink-0 cursor-pointer transition disabled:opacity-50"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
            </div>
          }
          bottomSlot={
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              {/* Primary Status Tabs (No Count Numbers) */}
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
                {STATUS_TABS.map((tab) => {
                  const isActive = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id)}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer transition shrink-0 ${
                        isActive
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      {tab.dot && (
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            isActive ? 'bg-white animate-pulse' : 'bg-emerald-400 animate-pulse'
                          }`}
                        />
                      )}
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Format Filter Track */}
              <div className="inline-flex items-center gap-1 bg-white/10 p-1 rounded-md border border-white/10 self-start sm:self-auto overflow-x-auto scrollbar-hide">
                {FORMAT_OPTIONS.map((fmt) => {
                  const isActive = formatFilter === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      type="button"
                      onClick={() => setFormatFilter(fmt.id)}
                      className={`px-3 py-1 rounded-[4px] text-xs font-bold whitespace-nowrap cursor-pointer transition shrink-0 ${
                        isActive
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'text-slate-300 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {fmt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          }
        />

        {/* Dynamic Series Quick-Filter Bar */}
        {!loading && seriesCategories.length > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <FilterTabsBar
              categories={seriesCategories}
              activeCategory={effectiveSeries}
              onSelect={setActiveSeries}
              fullWidth
            />
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-3 h-8 rounded-md bg-red-50 hover:bg-red-100 text-red-700 border border-red-200/80 text-xs font-bold cursor-pointer transition shrink-0"
              >
                <X className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        )}

        {/* Matches Grid */}
        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4 animate-pulse">
            {[...Array(9)].map((_, i) => (
              <div
                key={i}
                className="h-[148px] bg-white border border-gray-200 rounded-md p-3.5 flex flex-col justify-between"
              >
                <div className="flex items-center justify-between">
                  <div className="h-3 w-32 bg-gray-200/80 rounded" />
                  <div className="h-4 w-14 bg-gray-200/80 rounded-full" />
                </div>
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="h-3.5 w-20 bg-gray-200/80 rounded" />
                    <div className="h-4 w-20 bg-gray-200/80 rounded" />
                  </div>
                  <div className="flex items-center justify-between">
                    <div className="h-3.5 w-20 bg-gray-200/80 rounded" />
                    <div className="h-4 w-20 bg-gray-200/80 rounded" />
                  </div>
                </div>
                <div className="h-3 w-40 bg-gray-100 rounded" />
              </div>
            ))}
          </div>
        ) : filteredList.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-md p-12 text-center shadow-xs">
            <Calendar className="w-9 h-9 text-gray-300 mx-auto mb-2.5" />
            <p className="text-sm font-extrabold text-gray-900">No matches found</p>
            <p className="text-xs text-gray-500 mt-1">
              Try switching tabs, changing format, or clearing your search filter.
            </p>
            {hasActiveFilter && (
              <button
                type="button"
                onClick={resetFilters}
                className="mt-4 px-4 py-2 rounded-md bg-gray-900 hover:bg-red-600 text-white text-xs font-bold transition cursor-pointer"
              >
                Reset filters
              </button>
            )}
          </div>
        ) : showGroupedSections ? (
          <div className="space-y-7">
            {sections.live.length > 0 && (
              <section className="space-y-3.5">
                <SectionHeading title="Live Now" tone="live" />
                <div className={MATCH_GRID_CLASS}>
                  {sections.live.map((match) => (
                    <MatchScoreCard
                      key={match.match_id}
                      match={match}
                      className="w-full"
                    />
                  ))}
                </div>
              </section>
            )}

            {sections.recentResults.length > 0 && (
              <section className="space-y-3.5">
                <SectionHeading title="Recent Results" tone="recent" />
                <div className={MATCH_GRID_CLASS}>
                  {sections.recentResults.map((match) => (
                    <MatchScoreCard
                      key={match.match_id}
                      match={match}
                      className="w-full"
                    />
                  ))}
                </div>
              </section>
            )}

            {sections.upcoming.length > 0 && (
              <section className="space-y-4">
                <SectionHeading title="Upcoming Fixtures" tone="upcoming" />
                <div className="space-y-4">
                  {upcomingDateGroups.map((group) => (
                    <div key={group.label} className="space-y-2.5">
                      <h3 className="text-[11px] font-extrabold uppercase tracking-wider text-gray-500 flex items-center gap-1.5">
                        <Calendar className="w-3 h-3 text-[#1e40af]" />
                        <span>{group.label}</span>
                      </h3>
                      <div className={MATCH_GRID_CLASS}>
                        {group.matches.map((match) => (
                          <MatchScoreCard
                            key={match.match_id}
                            match={match}
                            className="w-full"
                          />
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {sections.earlierResults.length > 0 && (
              <section className="space-y-3.5">
                <SectionHeading title="Earlier Results" tone="earlier" />
                <div className={MATCH_GRID_CLASS}>
                  {sections.earlierResults.map((match) => (
                    <MatchScoreCard
                      key={match.match_id}
                      match={match}
                      className="w-full"
                    />
                  ))}
                </div>
              </section>
            )}
          </div>
        ) : showUpcomingByDate ? (
          <div className="space-y-6">
            {upcomingDateGroups.map((group) => (
              <section key={group.label} className="space-y-3.5">
                <SectionHeading title={group.label} tone="upcoming" />
                <div className={MATCH_GRID_CLASS}>
                  {group.matches.map((match) => (
                    <MatchScoreCard
                      key={match.match_id}
                      match={match}
                      className="w-full"
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className={MATCH_GRID_CLASS}>
            {filteredList.map((match) => (
              <MatchScoreCard
                key={match.match_id}
                match={match}
                className="w-full"
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
