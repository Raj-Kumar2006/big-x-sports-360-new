import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Search, Calendar, Users, ChevronRight, RefreshCw, AlertCircle } from '../components/common/icons';
import {
  getTeamsList,
  getTeamInfo,
  getTeamMatches,
  getTeamPlayers,
} from '../services/cricketApi';
import TeamFlag from '../components/common/TeamFlag';
import MatchScoreCard from '../components/common/MatchScoreCard';
import { buildPlayerProfilePath } from '../lib/playerLinks';
import { extractSafeArray, getPlayerInitials, logClientError } from '../lib/cricketUtils';
import PageHeroHeader from '../components/common/PageHeroHeader';
import type { TeamDetails } from '../types';

type TeamTab = 'matches' | 'players';
type TeamCategoryFilter = 'featured' | 'international' | 'ipl' | 'leagues' | 'all';

const IPL_KEYWORDS = /\b(chennai super kings|mumbai indians|royal challengers|kolkata knight riders|delhi capitals|sunrisers hyderabad|rajasthan royals|punjab kings|lucknow super giants|gujarat titans)\b/i;
const MAJOR_LEAGUE_KEYWORDS = /\b(melbourne stars|melbourne renegades|sydney sixers|sydney thunder|brisbane heat|perth scorchers|adelaide strikers|hobart hurricanes|lahore qalandars|karachi kings|islamabad united|peshawar zalmi|multan sultans|quetta gladiators|mi cape town|joburg super kings|sunrisers eastern cape|paarl royals|durban super giants|pretoria capitals|trinbago knight riders|barbados royals|guyana amazon|jamaica tallawahs|saint lucia kings|st kitts)\b/i;
const MAJOR_INTL_NAMES = new Set([
  'india', 'australia', 'england', 'south africa', 'new zealand', 'pakistan',
  'sri lanka', 'west indies', 'bangladesh', 'afghanistan', 'zimbabwe', 'ireland',
  'india women', 'australia women', 'england women', 'south africa women',
  'new zealand women', 'west indies women', 'pakistan women', 'sri lanka women',
  'bangladesh women', 'netherlands', 'scotland', 'nepal', 'namibia', 'usa',
  'united states', 'uae', 'oman', 'canada',
]);

function classifyTeam(team: TeamDetails): 'international' | 'ipl' | 'league' | 'other' {
  const title = (team.title || '').trim();
  const titleLower = title.toLowerCase();
  const type = (team.type || '').toLowerCase();
  if (IPL_KEYWORDS.test(title)) return 'ipl';
  if (MAJOR_LEAGUE_KEYWORDS.test(title)) return 'league';
  if (type === 'country' || MAJOR_INTL_NAMES.has(titleLower)) return 'international';
  return 'other';
}

function teamPriorityScore(team: TeamDetails): number {
  const title = (team.title || '').trim().toLowerCase();
  const cls = classifyTeam(team);
  let score = 0;
  if (cls === 'international') score += MAJOR_INTL_NAMES.has(title) ? 1000 : 700;
  if (cls === 'ipl') score += 900;
  if (cls === 'league') score += 800;
  if (/\b(women|a|u19|xi|academy|emerging)\b/i.test(title)) score -= 80;
  if (team.logo_url || team.thumb_url) score += 25;
  return score;
}

/**
 * Deduplicate duplicate franchise/team records (e.g. duplicate Chennai Super Kings entries).
 * Keeps the record with the most complete metadata (logo_url / country / higher priority).
 */
function deduplicateTeams(teams: TeamDetails[]): TeamDetails[] {
  const byKey = new Map<string, TeamDetails>();
  for (const team of teams) {
    if (!team || !team.title) continue;
    const normTitle = team.title.trim().toLowerCase().replace(/\s+/g, ' ');
    const key = normTitle;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, team);
      continue;
    }
    const existingScore =
      (existing.logo_url ? 2 : 0) +
      (existing.thumb_url ? 1 : 0) +
      (existing.country ? 1 : 0) +
      (existing.type === 'country' || existing.type === 'club' ? 1 : 0);
    const currentScore =
      (team.logo_url ? 2 : 0) +
      (team.thumb_url ? 1 : 0) +
      (team.country ? 1 : 0) +
      (team.type === 'country' || team.type === 'club' ? 1 : 0);
    if (currentScore > existingScore) {
      byKey.set(key, team);
    }
  }
  return Array.from(byKey.values());
}

export default function TeamsPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedTid = searchParams.get('tid');

  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<TeamCategoryFilter>('featured');
  const [page, setPage] = useState(1);
  const [teams, setTeams] = useState<TeamDetails[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [listLoading, setListLoading] = useState(true);

  const [teamInfo, setTeamInfo] = useState<TeamDetails | null>(null);
  const [teamMatches, setTeamMatches] = useState<any[]>([]);
  const [teamPlayers, setTeamPlayers] = useState<any[]>([]);
  const [playersLoaded, setPlayersLoaded] = useState(false);
  const [matchesLoaded, setMatchesLoaded] = useState(false);
  const [playersError, setPlayersError] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<TeamTab>('matches');
  const [detailLoading, setDetailLoading] = useState(false);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setListLoading(true);
      const effectivePerPage = !query.trim() && categoryFilter !== 'all' ? 100 : 36;
      getTeamsList(page, effectivePerPage, query)
        .then((res) => {
          if (!active) return;
          const rawItems = extractSafeArray<TeamDetails>(res, ['items', 'teams', 'data']);
          const deduped = deduplicateTeams(rawItems);
          setTeams(deduped);
          setTotalPages(Number(res?.total_pages) || 1);
        })
        .catch((err) => {
          logClientError({ area: 'TeamsPage.list', endpoint: '/teams', error: err });
          if (active) setTeams([]);
        })
        .finally(() => {
          if (active) setListLoading(false);
        });
    }, 220);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [page, query, categoryFilter]);

  const loadTeamDetail = useCallback((tid: string) => {
    let active = true;
    setDetailLoading(true);
    setPlayersLoaded(false);
    setMatchesLoaded(false);
    setPlayersError(null);

    Promise.allSettled([
      getTeamInfo(tid),
      getTeamMatches(tid, 1, 20),
      getTeamPlayers(tid, 1, 40),
    ])
      .then(([infoRes, matchesRes, playersRes]) => {
        if (!active) return;
        setTeamInfo(infoRes.status === 'fulfilled' && infoRes.value ? infoRes.value : null);

        if (matchesRes.status === 'fulfilled') {
          setTeamMatches(extractSafeArray(matchesRes.value, ['items', 'matches', 'data']));
          setMatchesLoaded(true);
        } else {
          logClientError({ area: 'TeamsPage.matches', endpoint: `/teams/${tid}/matches`, entityId: tid, error: matchesRes.reason });
          setTeamMatches([]);
          setMatchesLoaded(true);
        }

        if (playersRes.status === 'fulfilled') {
          const safePlayers = extractSafeArray(playersRes.value, ['items', 'players', 'squads', 'data']);
          setTeamPlayers(safePlayers);
          setPlayersLoaded(true);
          setPlayersError(null);
        } else {
          logClientError({ area: 'TeamsPage.players', endpoint: `/teams/${tid}/player`, entityId: tid, error: playersRes.reason });
          setTeamPlayers([]);
          setPlayersLoaded(true);
          setPlayersError('Squad information is temporarily unavailable. Please try again.');
        }
      })
      .finally(() => {
        if (active) setDetailLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedTid) {
      setTeamInfo(null);
      setTeamMatches([]);
      setTeamPlayers([]);
      setPlayersLoaded(false);
      setMatchesLoaded(false);
      setPlayersError(null);
      return;
    }
    return loadTeamDetail(selectedTid);
  }, [selectedTid, loadTeamDetail]);

  const displayedTeams = useMemo(() => {
    const sorted = [...teams].sort((a, b) => {
      const diff = teamPriorityScore(b) - teamPriorityScore(a);
      if (diff !== 0) return diff;
      return (a.title || '').localeCompare(b.title || '');
    });

    if (query.trim() || categoryFilter === 'all') return sorted;

    if (categoryFilter === 'international') {
      const intl = sorted.filter((t) => classifyTeam(t) === 'international');
      return intl.length > 0 ? intl : sorted;
    }
    if (categoryFilter === 'ipl') {
      const ipl = sorted.filter((t) => classifyTeam(t) === 'ipl');
      return ipl.length > 0 ? ipl : sorted;
    }
    if (categoryFilter === 'leagues') {
      const lg = sorted.filter((t) => classifyTeam(t) === 'league' || classifyTeam(t) === 'ipl');
      return lg.length > 0 ? lg : sorted;
    }
    // 'featured': international + IPL + major leagues first, then remaining teams
    return sorted;
  }, [teams, categoryFilter, query]);

  return (
    <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-5">
        <PageHeroHeader
          badge={selectedTid ? teamInfo?.type || 'Team Profile' : 'Teams & Franchises'}
          title={selectedTid && teamInfo ? teamInfo.title : 'Cricket Teams'}
          accentWord={selectedTid ? undefined : 'Directory'}
          subtitle={
            selectedTid && teamInfo
              ? `${teamInfo.abbr || ''} • ${(teamInfo.country || '').toUpperCase()} • Official match schedule and squad roster.`
              : 'Explore international cricket boards and T20 league franchises with complete fixtures & squads.'
          }
          onBack={selectedTid ? () => setSearchParams({}) : undefined}
          backLabel={selectedTid ? 'All Teams' : undefined}
          rightSlot={
            selectedTid && teamInfo ? (
              <div className="flex items-center gap-3 bg-white/10 border border-white/10 rounded-md px-4 py-2.5">
                <TeamFlag
                  teamName={teamInfo.title}
                  shortName={teamInfo.abbr}
                  logoUrl={teamInfo.logo_url || teamInfo.thumb_url}
                  size="md"
                />
                <div className="text-left">
                  <span className="text-xs font-extrabold text-white block">{teamInfo.abbr || teamInfo.title}</span>
                  <span className="text-[11px] text-slate-300 capitalize">{teamInfo.type || 'Team'}</span>
                </div>
              </div>
            ) : (
              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search teams..."
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-md bg-white/10 border border-white/15 focus:border-red-400 focus:bg-slate-900/90 text-[16px] sm:text-sm text-white placeholder:text-slate-400 outline-none transition"
                />
              </div>
            )
          }
          bottomSlot={
            selectedTid ? (
              <div className="flex flex-wrap items-center gap-2">
                {[
                  {
                    id: 'matches',
                    label: matchesLoaded ? `Matches (${teamMatches.length})` : 'Matches',
                    icon: Calendar,
                  },
                  {
                    id: 'players',
                    label:
                      playersLoaded && !playersError
                        ? `Squad Roster (${teamPlayers.length})`
                        : 'Squad Roster',
                    icon: Users,
                  },
                ].map((tab) => {
                  const Icon = tab.icon;
                  const active = detailTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setDetailTab(tab.id as TeamTab)}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition ${active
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
            ) : (
              <div className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide">
                {(
                  [
                    { id: 'featured', label: 'Featured' },
                    { id: 'international', label: 'International' },
                    { id: 'ipl', label: 'IPL' },
                    { id: 'leagues', label: 'Major Leagues' },
                    { id: 'all', label: 'All Teams' },
                  ] as Array<{ id: TeamCategoryFilter; label: string }>
                ).map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => {
                      setCategoryFilter(cat.id);
                      setPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold whitespace-nowrap cursor-pointer transition shrink-0 ${categoryFilter === cat.id
                      ? 'bg-red-600 text-white shadow-xs'
                      : 'bg-white/5 text-slate-300 hover:text-white hover:bg-white/10'
                      }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            )
          }
        />

        {/* Team Detail vs Teams Directory */}
        {selectedTid ? (
          detailLoading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-32 bg-white border border-gray-200 rounded-md" />
              ))}
            </div>
          ) : detailTab === 'matches' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {teamMatches.length === 0 ? (
                <div className="col-span-full bg-white border border-gray-200 rounded-md p-10 text-center text-sm text-gray-500">
                  No recent or upcoming fixtures found for this team.
                </div>
              ) : (
                teamMatches.map((m) => (
                  <MatchScoreCard key={m.match_id} match={m} className="w-full" />
                ))
              )}
            </div>
          ) : playersError ? (
            <div className="bg-white border border-gray-200 rounded-md p-10 text-center space-y-3">
              <AlertCircle className="w-8 h-8 text-amber-500 mx-auto" />
              <p className="text-sm font-bold text-gray-800">{playersError}</p>
              <button
                type="button"
                onClick={() => selectedTid && loadTeamDetail(selectedTid)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Try again
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
              {teamPlayers.length === 0 ? (
                <div className="col-span-full bg-white border border-gray-200 rounded-md p-10 text-center text-sm text-gray-500">
                  Squad not announced yet for this team.
                </div>
              ) : (
                teamPlayers.map((p: any, idx: number) => (
                  <button
                    key={p?.pid || idx}
                    type="button"
                    onClick={() =>
                      navigate(
                        buildPlayerProfilePath(
                          p?.pid || 0,
                          p?.title || p?.short_name || 'Player',
                          teamInfo?.title || teamInfo?.abbr
                        )
                      )
                    }
                    className="bg-white border border-gray-200/90 hover:border-red-300 rounded-md p-4 flex items-center justify-between gap-3 text-left shadow-2xs hover:shadow-md transition-[box-shadow,border-color] duration-200 cursor-pointer group"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-md bg-gradient-to-br from-[#0f172a] to-slate-800 text-white flex items-center justify-center font-extrabold text-xs shrink-0">
                        {getPlayerInitials(p?.title || p?.short_name)}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-extrabold text-gray-900 group-hover:text-red-600 leading-snug transition-colors">
                          {p?.title || p?.short_name || 'Player'}
                        </p>
                        <p className="text-[11px] text-gray-500 capitalize">
                          {p?.playing_role || 'Player'} {p?.batting_style ? `• ${p.batting_style}` : ''}
                        </p>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-gray-400 group-hover:text-red-600 shrink-0" />
                  </button>
                ))
              )}
            </div>
          )
        ) : listLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 animate-pulse">
            {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
              <div key={i} className="h-24 bg-white border border-gray-200 rounded-md" />
            ))}
          </div>
        ) : displayedTeams.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-md p-12 text-center text-sm text-gray-500">
            No teams matched your search.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {displayedTeams.map((team) => (
                <button
                  key={team.tid}
                  type="button"
                  title={team.title}
                  aria-label={`${team.title} (${team.abbr || team.type || 'team'})`}
                  onClick={() => setSearchParams({ tid: String(team.tid) })}
                  className="bg-white border border-gray-200/90 hover:border-red-300 rounded-md p-4 text-left shadow-2xs hover:shadow-md transition-[box-shadow,border-color] duration-200 flex items-center justify-between gap-3 cursor-pointer group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-md bg-slate-50 border border-gray-200/80 flex items-center justify-center shrink-0">
                      <TeamFlag
                        teamName={team.title}
                        shortName={team.abbr}
                        logoUrl={team.logo_url || team.thumb_url}
                        size="sm"
                      />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm font-extrabold text-gray-900 group-hover:text-red-600 leading-snug break-words transition-colors">
                        {team.title}
                      </h2>
                      <p className="text-[11px] text-gray-500 uppercase font-semibold">
                        {team.abbr || '—'} • {team.type || 'team'}
                      </p>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-red-600 shrink-0 hidden sm:block" />
                </button>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 pt-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-4 py-2 rounded-md bg-white border border-gray-200 hover:border-red-300 text-xs font-bold text-gray-700 disabled:opacity-40 cursor-pointer transition"
                >
                  Previous
                </button>
                <span className="text-xs font-bold text-gray-600 font-numeric px-2">
                  Page {page} of {totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-4 py-2 rounded-md bg-white border border-gray-200 hover:border-red-300 text-xs font-bold text-gray-700 disabled:opacity-40 cursor-pointer transition"
                >
                  Next
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
