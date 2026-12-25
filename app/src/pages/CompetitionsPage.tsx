import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Calendar, Users, BarChart3, ChevronRight, AlertCircle, Search, X } from '../components/common/icons';
import {
  getCompetitions,
  getCompetitionInfo,
  getCompetitionMatches,
  getCompetitionSquads,
  getCompetitionStats,
} from '../services/cricketApi';
import TeamFlag from '../components/common/TeamFlag';
import MatchScoreCard from '../components/common/MatchScoreCard';
import { buildPlayerProfilePath } from '../lib/playerLinks';
import {
  extractSafeArray,
  formatStatValue,
  normalizeBblSeasonLabel,
} from '../lib/cricketUtils';
import PageHeroHeader from '../components/common/PageHeroHeader';
import type {
  Competition,
  CompetitionSquadGroup,
  CompetitionStatTypeGroup,
} from '../types';

type CompStatus = 'live' | 'fixture' | 'result';
type DetailTab = 'matches' | 'squads' | 'stats';

function getLeaderboardMetricConfig(statType: string): {
  label: string;
  getValue: (row: any) => string;
  secondaryLabel: string;
  getSecondary: (row: any) => string;
} {
  const key = statType.toLowerCase();
  if (key.includes('most_fours') || key.includes('most_4')) {
    return {
      label: '4s',
      getValue: (r) => formatStatValue(r.run4 ?? r.fours ?? r.four),
      secondaryLabel: 'Runs',
      getSecondary: (r) => formatStatValue(r.runs),
    };
  }
  if (key.includes('most_sixes') || key.includes('most_6')) {
    return {
      label: '6s',
      getValue: (r) => formatStatValue(r.run6 ?? r.sixes ?? r.six),
      secondaryLabel: 'Runs',
      getSecondary: (r) => formatStatValue(r.runs),
    };
  }
  if (key.includes('fifties') || key.includes('50')) {
    return {
      label: '50s',
      getValue: (r) => formatStatValue(r.run50 ?? r.fifties),
      secondaryLabel: 'Runs',
      getSecondary: (r) => formatStatValue(r.runs),
    };
  }
  if (key.includes('hundreds') || key.includes('centuries') || key.includes('100')) {
    return {
      label: '100s',
      getValue: (r) => formatStatValue(r.run100 ?? r.hundreds),
      secondaryLabel: 'Runs',
      getSecondary: (r) => formatStatValue(r.runs),
    };
  }
  if (key.includes('highest_score') || key.includes('best_score')) {
    return {
      label: 'HS',
      getValue: (r) => formatStatValue(r.highest ?? r.hs),
      secondaryLabel: 'Runs',
      getSecondary: (r) => formatStatValue(r.runs),
    };
  }
  if (key.includes('strike_rate') && key.startsWith('batting')) {
    return {
      label: 'SR',
      getValue: (r) => formatStatValue(r.strike ?? r.sr),
      secondaryLabel: 'Runs',
      getSecondary: (r) => formatStatValue(r.runs),
    };
  }
  if (key.includes('average') && key.startsWith('batting')) {
    return {
      label: 'Avg',
      getValue: (r) => formatStatValue(r.average ?? r.avg),
      secondaryLabel: 'Runs',
      getSecondary: (r) => formatStatValue(r.runs),
    };
  }
  if (key.includes('economy') || key.includes('econ')) {
    return {
      label: 'Econ',
      getValue: (r) => formatStatValue(r.econ ?? r.economy),
      secondaryLabel: 'Wkts',
      getSecondary: (r) => formatStatValue(r.wickets),
    };
  }
  if (key.includes('best_bowling') || key.includes('bbi')) {
    return {
      label: 'BBI',
      getValue: (r) => formatStatValue(r.bestinning ?? r.bbi),
      secondaryLabel: 'Wkts',
      getSecondary: (r) => formatStatValue(r.wickets),
    };
  }
  if (key.includes('four_wicket') || key.includes('4w')) {
    return {
      label: '4w',
      getValue: (r) => formatStatValue(r.wicket4i ?? r.four_wickets),
      secondaryLabel: 'Wkts',
      getSecondary: (r) => formatStatValue(r.wickets),
    };
  }
  if (key.includes('five_wicket') || key.includes('5w')) {
    return {
      label: '5w',
      getValue: (r) => formatStatValue(r.wicket5i ?? r.five_wickets),
      secondaryLabel: 'Wkts',
      getSecondary: (r) => formatStatValue(r.wickets),
    };
  }
  if (key.includes('strike_rate') && key.startsWith('bowling')) {
    return {
      label: 'SR',
      getValue: (r) => formatStatValue(r.strike ?? r.sr),
      secondaryLabel: 'Wkts',
      getSecondary: (r) => formatStatValue(r.wickets),
    };
  }
  if (key.includes('average') && key.startsWith('bowling')) {
    return {
      label: 'Avg',
      getValue: (r) => formatStatValue(r.average ?? r.avg),
      secondaryLabel: 'Wkts',
      getSecondary: (r) => formatStatValue(r.wickets),
    };
  }
  if (key.startsWith('bowling')) {
    return {
      label: 'Wkts',
      getValue: (r) => formatStatValue(r.wickets),
      secondaryLabel: 'Econ',
      getSecondary: (r) => formatStatValue(r.econ),
    };
  }
  return {
    label: 'Runs',
    getValue: (r) => formatStatValue(r.runs),
    secondaryLabel: 'SR',
    getSecondary: (r) => formatStatValue(r.strike),
  };
}

function formatSeriesDateSpan(start?: string, end?: string): string {
  const fmt = (raw?: string, includeYear = false) => {
    if (!raw) return '';
    const datePart = String(raw).trim().split(/\s+/)[0];
    const [y, m, d] = datePart.split('-').map(Number);
    if (!y || !m || !d) return '';
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const mon = months[m - 1];
    if (!mon) return '';
    return includeYear ? `${d} ${mon} ${y}` : `${d} ${mon}`;
  };

  const sYear = start ? String(start).slice(0, 4) : '';
  const eYear = end ? String(end).slice(0, 4) : '';
  const diffYears = Boolean(sYear && eYear && sYear !== eYear);
  const s = fmt(start, diffYears);
  const e = fmt(end, diffYears);
  if (s && e && s !== e) return `${s} – ${e}`;
  return s || e || '';
}

export default function CompetitionsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedCid = searchParams.get('cid');
  const teamsParam = searchParams.get('teams') || '';
  const tabParam = searchParams.get('tab');

  const filterTeamPair = useMemo(() => {
    const parts = teamsParam
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    return parts.length === 2 ? ([parts[0], parts[1]] as const) : null;
  }, [teamsParam]);

  // List state
  const [statusFilter, setStatusFilter] = useState<CompStatus>('live');
  const [searchQuery, setSearchQuery] = useState('');
  const [competitions, setCompetitions] = useState<Competition[]>([]);
  const [listLoading, setListLoading] = useState(true);

  // Detail state
  const [compInfo, setCompInfo] = useState<Competition | null>(null);
  const [matches, setMatches] = useState<any[]>([]);
  const [squads, setSquads] = useState<CompetitionSquadGroup[]>([]);
  const [statTypes, setStatTypes] = useState<CompetitionStatTypeGroup[]>([]);
  const [selectedStatType, setSelectedStatType] = useState<string>('batting_most_runs');
  const [statRows, setStatRows] = useState<any[]>([]);
  const [detailTab, setDetailTab] = useState<DetailTab>('matches');
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailCountsLoaded, setDetailCountsLoaded] = useState(false);
  const [statsLoading, setStatsLoading] = useState(false);
  const navigate = useNavigate();

  useEffect(() => {
    let active = true;
    setListLoading(true);
    getCompetitions(statusFilter, 1, 50)
      .then((res) => {
        if (active) setCompetitions(res?.items || []);
      })
      .catch(() => {
        if (active) setCompetitions([]);
      })
      .finally(() => {
        if (active) setListLoading(false);
      });
    return () => {
      active = false;
    };
  }, [statusFilter]);

  const filteredCompetitions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return competitions;
    return competitions.filter((comp) => {
      const text = `${comp.title || ''} ${comp.abbr || ''} ${comp.season || ''} ${comp.category || ''} ${comp.game_format || ''}`.toLowerCase();
      return text.includes(q);
    });
  }, [competitions, searchQuery]);

  useEffect(() => {
    if (!selectedCid) {
      setCompInfo(null);
      setDetailCountsLoaded(false);
      return;
    }
    let active = true;
    setDetailLoading(true);
    setDetailCountsLoaded(false);
    setDetailTab(
      tabParam === 'stats' || tabParam === 'squads' || tabParam === 'matches'
        ? tabParam
        : 'matches'
    );

    Promise.allSettled([
      getCompetitionInfo(selectedCid),
      getCompetitionMatches(selectedCid, 1, 50),
      getCompetitionSquads(selectedCid),
      getCompetitionStats(selectedCid),
    ])
      .then(([infoRes, matchesRes, squadsRes, statsRes]) => {
        if (!active) return;
        setCompInfo(infoRes.status === 'fulfilled' ? infoRes.value : null);
        setMatches(matchesRes.status === 'fulfilled' ? extractSafeArray(matchesRes.value, ['items', 'matches']) : []);
        setSquads(squadsRes.status === 'fulfilled' ? extractSafeArray(squadsRes.value, ['squads', 'items']) : []);
        setDetailCountsLoaded(true);
        if (statsRes.status === 'fulfilled' && statsRes.value) {
          setStatTypes(statsRes.value.stat_types || []);
          const firstGroup = statsRes.value.stat_types?.[0];
          const firstKey = firstGroup ? Object.keys(firstGroup.types || {})[0] : 'batting_most_runs';
          if (firstKey) setSelectedStatType(firstKey);
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedCid]);

  useEffect(() => {
    if (!selectedCid || detailTab !== 'stats' || !selectedStatType) return;
    let active = true;
    setStatsLoading(true);

    getCompetitionStats(selectedCid, selectedStatType, undefined, 1, 25)
      .then((res) => {
        if (active) setStatRows(res?.stats || []);
      })
      .catch(() => {
        if (active) setStatRows([]);
      })
      .finally(() => {
        if (active) setStatsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [selectedCid, detailTab, selectedStatType]);

  const displayedMatches = useMemo(() => {
    if (!filterTeamPair) return matches;
    const [idA, idB] = filterTeamPair;
    return matches.filter((m) => {
      const ma = Number(m?.teama?.team_id);
      const mb = Number(m?.teamb?.team_id);
      return (ma === idA && mb === idB) || (ma === idB && mb === idA);
    });
  }, [matches, filterTeamPair]);

  return (
    <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-5">
        <PageHeroHeader
          badge={selectedCid ? compInfo?.game_format || compInfo?.category || 'Tournament Hub' : 'Tournaments & Tours'}
          title={selectedCid && compInfo ? normalizeBblSeasonLabel(compInfo.title) : 'Cricket Series'}
          accentWord={selectedCid ? undefined : '& Tournaments'}
          subtitle={
            selectedCid && compInfo
              ? `Season ${compInfo.season || 'Current'} • ${compInfo.total_matches || (detailCountsLoaded ? matches.length : '—')} scheduled matches • Complete fixtures, squads & leaderboards.`
              : 'Browse live international tours, T20 leagues, full team squads and series leaderboards.'
          }
          onBack={selectedCid ? () => setSearchParams({}) : undefined}
          backLabel={selectedCid ? 'All Competitions' : undefined}
          rightSlot={
            !selectedCid ? (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full sm:w-auto">
                <div className="relative w-full sm:w-60">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search"
                    className="w-full h-9.5 pl-9 pr-8 rounded-md bg-white/10 border border-white/15 focus:border-red-400 focus:bg-slate-900/90 text-[16px] sm:text-xs font-medium text-white placeholder:text-slate-400 outline-none transition"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded bg-white/15 hover:bg-white/25 text-slate-200 flex items-center justify-center cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div className="inline-flex items-center gap-1 bg-white/10 p-1 rounded-md border border-white/10 shrink-0">
                  {[
                    { id: 'live', label: 'Live' },
                    { id: 'fixture', label: 'Upcoming' },
                    { id: 'result', label: 'Completed' },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setStatusFilter(t.id as CompStatus)}
                      className={`flex-1 sm:flex-initial px-3.5 py-1.5 rounded-[4px] text-xs font-bold transition cursor-pointer ${
                        statusFilter === t.id
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'text-slate-300 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>
            ) : undefined
          }
          bottomSlot={
            selectedCid ? (
              <div className="flex flex-wrap items-center gap-2">
                {[
                  { id: 'matches', label: detailCountsLoaded ? `Matches (${displayedMatches.length})` : 'Matches', icon: Calendar },
                  { id: 'squads', label: detailCountsLoaded ? `Squads (${squads.length})` : 'Squads', icon: Users },
                  { id: 'stats', label: 'Series Leaderboards', icon: BarChart3 },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = detailTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDetailTab(tab.id as DetailTab)}
                      className={`px-3.5 py-1.5 rounded-md text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition ${
                        active
                          ? 'bg-red-600 text-white shadow-xs'
                          : 'bg-white/5 text-slate-300 hover:text-white hover:bg-white/10'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>
            ) : undefined
          }
        />

        {/* Selected Competition Detail Workspace */}
        {selectedCid ? (
          detailLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-36 bg-white border border-gray-200 rounded-md" />
              ))}
            </div>
          ) : (
            <div className="space-y-4">
              {/* Matches Tab */}
              {detailTab === 'matches' && (
                <div className="space-y-3">
                  {filterTeamPair && (
                    <div className="bg-white border border-gray-200 rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-gray-700">
                        Showing schedule only between these 2 teams ({displayedMatches.length})
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSearchParams({ cid: String(selectedCid), tab: 'matches' })
                        }
                        className="px-3 py-1 rounded-md bg-gray-900 hover:bg-gray-800 text-white font-bold text-[11px] transition cursor-pointer"
                      >
                        Show All Series Matches
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {displayedMatches.length === 0 ? (
                      <div className="col-span-full bg-white border border-gray-200 rounded-md p-10 text-center text-sm text-gray-500">
                        {filterTeamPair
                          ? 'No head-to-head matches found between these 2 teams in this series.'
                          : 'No matches found for this competition.'}
                      </div>
                    ) : (
                      displayedMatches.map((m) => (
                        <MatchScoreCard key={m.match_id} match={m} className="w-full" />
                      ))
                    )}
                  </div>
                </div>
              )}

              {/* Squads Tab */}
              {detailTab === 'squads' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {squads.length === 0 ? (
                    <div className="col-span-full bg-white border border-gray-200 rounded-md p-10 text-center text-sm text-gray-500">
                      Squad rosters have not been announced yet.
                    </div>
                  ) : (
                    squads.map((sq, idx) => (
                      <div key={sq.team_id || idx} className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-2xs">
                        <div className="px-4 py-3.5 bg-[#0f172a] text-white flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <TeamFlag
                              teamName={sq.team?.title || sq.title}
                              shortName={sq.team?.abbr}
                              logoUrl={sq.team?.logo_url}
                              size="sm"
                            />
                            <h3 className="font-extrabold text-sm">{sq.team?.title || sq.title}</h3>
                          </div>
                          <span className="text-[11px] font-bold text-slate-300 bg-white/10 px-2.5 py-0.5 rounded-full">
                            {(sq.players || []).length} players
                          </span>
                        </div>
                        <div className="p-3 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                          {(sq.players || []).map((p: any, pIdx: number) => (
                            <button
                              key={p.pid || pIdx}
                              type="button"
                              onClick={() =>
                                navigate(
                                  buildPlayerProfilePath(
                                    p.pid || p.player_id || 0,
                                    p.title || p.name,
                                    sq.team?.title || sq.team?.abbr
                                  )
                                )
                              }
                              className="px-3 py-2 rounded-md bg-gray-50/70 hover:bg-red-50/60 border border-gray-100 hover:border-red-200 flex items-center justify-between text-left transition cursor-pointer group"
                            >
                              <span className="text-xs font-bold text-gray-800 group-hover:text-red-600 truncate">
                                {p.title || p.name}
                              </span>
                              <span className="text-[10px] font-bold uppercase text-gray-500 bg-white border border-gray-200 px-2 py-0.5 rounded-full shrink-0">
                                {p.playing_role || p.role || 'player'}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* Stats & Statistic Types Tab */}
              {detailTab === 'stats' && (
                <div className="bg-white border border-gray-200 rounded-md p-4 sm:p-6 shadow-xs space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
                    <div>
                      <h3 className="text-base font-extrabold text-gray-900">Series Leaderboard</h3>
                      <p className="text-xs text-gray-500">Top performers sorted by tournament statistics</p>
                    </div>
                    <select
                      value={selectedStatType}
                      onChange={(e) => setSelectedStatType(e.target.value)}
                      className="px-3.5 py-2 rounded-md border border-gray-200 bg-gray-50 text-xs font-bold text-gray-900 outline-none focus:border-red-500 cursor-pointer"
                    >
                      {statTypes.length > 0 ? (
                        statTypes.map((grp) => (
                          <optgroup key={grp.group_title} label={grp.group_title}>
                            {Object.entries(grp.types || {}).map(([key, label]) => (
                              <option key={key} value={key}>
                                {label}
                              </option>
                            ))}
                          </optgroup>
                        ))
                      ) : (
                        <>
                          <option value="batting_most_runs">Most Runs</option>
                          <option value="bowling_top_wicket_takers">Most Wickets</option>
                        </>
                      )}
                    </select>
                  </div>

                  {statsLoading ? (
                    <div className="space-y-2 animate-pulse">
                      {[1, 2, 3, 4, 5].map((i) => (
                        <div key={i} className="h-11 bg-gray-100 rounded-lg" />
                      ))}
                    </div>
                  ) : statRows.length === 0 ? (
                    <div className="py-10 text-center text-xs text-gray-500">
                      <AlertCircle className="w-6 h-6 text-gray-300 mx-auto mb-2" />
                      No leaderboard records returned for this statistic category yet.
                    </div>
                  ) : (() => {
                    const metric = getLeaderboardMetricConfig(selectedStatType);
                    return (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs sm:text-sm text-left">
                        <thead>
                          <tr className="border-b border-gray-200 text-gray-400 uppercase text-[10.5px]">
                            <th className="py-2.5 pr-3">Pos</th>
                            <th className="py-2.5 pr-3">Player</th>
                            <th className="py-2.5 pr-3">Team</th>
                            <th className="py-2.5 px-2 text-right">Mat</th>
                            <th className="py-2.5 px-2 text-right">{metric.label}</th>
                            <th className="py-2.5 px-2 text-right">{metric.secondaryLabel}</th>
                            <th className="py-2.5 pl-2 text-right">Avg</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-100">
                          {statRows.map((row, idx) => (
                            <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                              <td className="py-3 pr-3 font-numeric">
                                <span
                                  className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-extrabold ${
                                    idx === 0
                                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                      : idx === 1
                                        ? 'bg-slate-200 text-slate-800'
                                        : idx === 2
                                          ? 'bg-orange-100 text-orange-800'
                                          : 'text-gray-500'
                                  }`}
                                >
                                  {idx + 1}
                                </span>
                              </td>
                              <td className="py-3 pr-3">
                                <button
                                  type="button"
                                  onClick={() =>
                                    navigate(
                                      buildPlayerProfilePath(
                                        row.player?.pid || 0,
                                        row.player?.title || row.player?.short_name || 'Player',
                                        row.team?.title || row.team?.abbr
                                      )
                                    )
                                  }
                                  className="font-bold text-gray-900 hover:text-red-600 cursor-pointer text-left transition"
                                >
                                  {row.player?.title || row.player?.short_name || '—'}
                                </button>
                              </td>
                              <td className="py-3 pr-3 font-bold text-gray-600 text-xs">
                                {row.team?.abbr || row.team?.title || '—'}
                              </td>
                              <td className="py-3 px-2 text-right font-numeric text-gray-600">{formatStatValue(row.matches)}</td>
                              <td className="py-3 px-2 text-right font-extrabold text-red-600 font-numeric">
                                {metric.getValue(row)}
                              </td>
                              <td className="py-3 px-2 text-right font-numeric text-gray-700">
                                {metric.getSecondary(row)}
                              </td>
                              <td className="py-3 pl-2 text-right font-numeric text-gray-700">
                                {formatStatValue(row.average)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )
        ) : listLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5 animate-pulse">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-36 bg-white border border-gray-200 rounded-md" />
            ))}
          </div>
        ) : filteredCompetitions.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-md p-12 text-center space-y-3">
            <p className="text-sm font-bold text-gray-700">
              {searchQuery
                ? `No series found matching "${searchQuery}"`
                : 'No competitions available in this filter right now.'}
            </p>
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="px-4 py-1.5 rounded-md bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold transition cursor-pointer"
              >
                Clear search
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredCompetitions.map((comp) => {
              const statusLower = String(comp.status || '').toLowerCase();
              const isOngoingSeries = statusLower === 'live';
              const isUpcomingComp = statusLower === 'fixture' || statusLower === 'upcoming';
              const hasActiveLiveMatch = Boolean((comp as any).live_match_count > 0 || (comp as any).has_live_match);
              const formatLabel = (
                comp.game_format ||
                comp.match_format ||
                comp.type ||
                'Cricket'
              ).toUpperCase();
              const categoryLabel = comp.category
                ? comp.category.charAt(0).toUpperCase() + comp.category.slice(1)
                : '';
              const dateSpan = formatSeriesDateSpan(comp.datestart, comp.dateend);

              return (
                <button
                  key={comp.cid}
                  type="button"
                  onClick={() => setSearchParams({ cid: String(comp.cid) })}
                  className="group/series bg-white rounded-md border border-gray-200/90 shadow-xs hover:shadow-md hover:border-gray-300 transition-[box-shadow,border-color] duration-200 p-4 text-left flex flex-col justify-between gap-3 cursor-pointer"
                >
                  {/* Top Row: Format · Category | Status Pill */}
                  <div className="flex items-center justify-between gap-2 min-h-[20px]">
                    <p className="text-[11px] leading-tight truncate min-w-0">
                      <span className="font-bold text-gray-900">{formatLabel}</span>
                      {categoryLabel && (
                        <span className="font-medium text-gray-500"> · {categoryLabel}</span>
                      )}
                    </p>

                    {hasActiveLiveMatch ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider text-white bg-[#0f7b3f] shrink-0">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
                        LIVE
                      </span>
                    ) : isOngoingSeries ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200/80 shrink-0">
                        Ongoing
                      </span>
                    ) : isUpcomingComp ? (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold text-[#1e40af] bg-[#eef2f8] shrink-0">
                        Upcoming
                      </span>
                    ) : (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold text-gray-700 bg-gray-100 shrink-0">
                        Completed
                      </span>
                    )}
                  </div>

                  {/* Middle: Series Title + Clean Metadata */}
                  <div className="space-y-1.5">
                    <h2 className="text-[15px] font-extrabold text-gray-950 group-hover/series:text-red-600 transition-colors line-clamp-2 leading-snug tracking-tight">
                      {normalizeBblSeasonLabel(comp.title)}
                    </h2>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-gray-500 font-numeric">
                      <span>Season {comp.season || 'Current'}</span>
                      {Number(comp.total_matches || 0) > 0 && (
                        <>
                          <span className="text-gray-300">•</span>
                          <span className="font-semibold text-gray-700">
                            {comp.total_matches} Matches
                          </span>
                        </>
                      )}
                      {dateSpan && (
                        <>
                          <span className="text-gray-300">•</span>
                          <span>{dateSpan}</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Bottom Bar */}
                  <div className="pt-2.5 border-t border-gray-100 flex items-center justify-between text-[11px]">
                    <span className="font-medium text-gray-500">Fixtures · Squads · Stats</span>
                    <span className="inline-flex items-center gap-0.5 font-bold text-red-600">
                      View Series
                      <ChevronRight className="w-3.5 h-3.5 group-hover/series:translate-x-0.5 transition-transform" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
