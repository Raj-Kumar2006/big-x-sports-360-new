import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, ChevronRight } from '../components/common/icons';
import { searchPlayers } from '../services/cricketApi';
import { buildPlayerProfilePath } from '../lib/playerLinks';
import {
  extractSafeArray,
  getPlayerInitials,
  sortPlayersByRelevance,
} from '../lib/cricketUtils';
import PageHeroHeader from '../components/common/PageHeroHeader';
import TeamFlag from '../components/common/TeamFlag';
import type { PlayerProfile } from '../types';

const QUICK_SEARCHES = ['Kohli', 'Rohit', 'Bumrah', 'Cummins', 'Babar', 'Rashid', 'Smriti'];
type RoleFilter = 'all' | 'bat' | 'bowl' | 'allround' | 'wk';

function formatRoleLabel(role?: string): string {
  switch ((role || '').toLowerCase()) {
    case 'bat':
      return 'Batsman';
    case 'bowl':
      return 'Bowler';
    case 'all':
      return 'All-Rounder';
    case 'wk':
      return 'Wicket-Keeper';
    default:
      return role || 'Cricketer';
  }
}

export default function PlayersPage() {
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [page, setPage] = useState(1);
  const [players, setPlayers] = useState<PlayerProfile[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      const effectivePerPage = query.trim() ? 50 : 24;
      searchPlayers(query, page, effectivePerPage)
        .then((res) => {
          if (!active) return;
          const safeItems = extractSafeArray<PlayerProfile>(res, ['items', 'players', 'data']);
          setPlayers(sortPlayersByRelevance(safeItems, query));
          setTotalPages(Number(res?.total_pages) || 1);
        })
        .catch(() => {
          if (active) setPlayers([]);
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, 260);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, page]);

  const filteredPlayers = useMemo(() => {
    if (roleFilter === 'all') return players;
    return players.filter((p) => {
      const r = (p.playing_role || '').toLowerCase();
      if (roleFilter === 'bat') return r === 'bat' || r.includes('bat');
      if (roleFilter === 'bowl') return r === 'bowl' || r.includes('bowl');
      if (roleFilter === 'allround') return r === 'all' || r.includes('all');
      if (roleFilter === 'wk') return r === 'wk' || r.includes('keep');
      return true;
    });
  }, [players, roleFilter]);

  return (
    <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-5">
        <PageHeroHeader
          badge="Global Player Database"
          title="Player Search"
          accentWord="& Career Stats"
          subtitle="Search international and franchise cricketers for player profiles, roles and format-wise career statistics."
          rightSlot={
            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(1);
                }}
                placeholder="Search players..."
                className="w-full pl-10 pr-3.5 py-2.5 rounded-md bg-white/10 border border-white/15 focus:border-red-400 focus:bg-slate-900/90 text-[16px] sm:text-sm text-white placeholder:text-slate-400 outline-none transition"
              />
            </div>
          }
          bottomSlot={
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10.5px] font-bold text-slate-400 uppercase tracking-wider mr-1">
                  Trending:
                </span>
                {QUICK_SEARCHES.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => {
                      setQuery((prev) => (prev.toLowerCase() === term.toLowerCase() ? '' : term));
                      setPage(1);
                    }}
                    className={`px-3 py-1 rounded-full text-xs font-bold cursor-pointer transition ${
                      query.toLowerCase() === term.toLowerCase()
                        ? 'bg-red-600 text-white shadow-xs'
                        : 'bg-white/10 text-slate-300 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    {term}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-1 overflow-x-auto scrollbar-hide shrink-0">
                {(
                  [
                    { id: 'all', label: 'All Roles' },
                    { id: 'bat', label: 'Batters' },
                    { id: 'bowl', label: 'Bowlers' },
                    { id: 'allround', label: 'All-Rounders' },
                    { id: 'wk', label: 'WKs' },
                  ] as Array<{ id: RoleFilter; label: string }>
                ).map((rf) => (
                  <button
                    key={rf.id}
                    type="button"
                    onClick={() => setRoleFilter(rf.id)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap cursor-pointer transition shrink-0 ${
                      roleFilter === rf.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {rf.label}
                  </button>
                ))}
              </div>
            </div>
          }
        />

        {/* Results Grid */}
        {loading ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 animate-pulse">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-24 bg-white border border-gray-200 rounded-md" />
            ))}
          </div>
        ) : filteredPlayers.length === 0 ? (
          <div className="bg-white border border-gray-200 rounded-md p-12 text-center text-sm text-gray-500">
            {query
              ? `No players found for “${query}”${roleFilter !== 'all' ? ' in this role' : ''}. Try another spelling or clear filters.`
              : 'No players match the selected role filter on this page.'}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 sm:gap-4">
              {filteredPlayers.map((p) => (
                <button
                  key={p.pid}
                  type="button"
                  onClick={() =>
                    navigate(
                      buildPlayerProfilePath(
                        p.pid,
                        p.title || p.short_name || 'Player',
                        p.nationality || p.country
                      )
                    )
                  }
                  className="bg-white border border-gray-200/90 hover:border-red-300 rounded-md p-4 flex items-center justify-between gap-3 text-left shadow-2xs hover:shadow-md transition-[box-shadow,border-color] duration-200 cursor-pointer group"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-12 h-12 rounded-md bg-gradient-to-br from-[#0f172a] via-[#1e293b] to-red-700 text-white flex items-center justify-center font-extrabold text-sm shrink-0 shadow-xs">
                      {getPlayerInitials(p.title || p.short_name)}
                    </div>
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-1.5">
                        <h2 className="text-sm font-extrabold text-gray-900 group-hover:text-red-600 truncate transition-colors">
                          {p.title || p.short_name}
                        </h2>
                        <TeamFlag teamName={p.nationality || p.country} size="xs" />
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                        <span className="px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200/70 font-bold">
                          {formatRoleLabel(p.playing_role)}
                        </span>
                        {p.batting_style && (
                          <span className="text-gray-500 font-medium truncate">
                            {p.batting_style}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-gray-300 group-hover:text-red-600 shrink-0 group-hover:translate-x-0.5 transition-all" />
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
