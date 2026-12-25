import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Trophy, Shield, Crown, ChevronRight } from '../components/common/icons';
import { getICCRankings } from '../services/cricketApi';
import { buildPlayerProfilePath } from '../lib/playerLinks';
import PageHeroHeader from '../components/common/PageHeroHeader';
import type { ICCRankingsResponse, ICCRankEntry } from '../types';

type GenderMode = 'men' | 'women';
type GroupTab = 'teams' | 'batsmen' | 'bowlers' | 'all-rounders' | 'wtc';
type FormatTab = 'tests' | 'odis' | 't20s';

export default function RankingsPage() {
  const navigate = useNavigate();
  const [data, setData] = useState<ICCRankingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [gender, setGender] = useState<GenderMode>('men');
  const [group, setGroup] = useState<GroupTab>('teams');
  const [format, setFormat] = useState<FormatTab>('odis');

  useEffect(() => {
    let active = true;
    setLoading(true);
    getICCRankings()
      .then((res) => {
        if (active) setData(res);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const activeRanksRoot = gender === 'women' ? data?.women_ranks : data?.ranks;
  const rows: ICCRankEntry[] =
    group !== 'wtc' && activeRanksRoot?.[group]?.[format]
      ? activeRanksRoot[group][format]
      : [];
  const wtcRows = data?.test_championship_ranking || [];

  const podiumRows = group !== 'wtc' ? rows.slice(0, 3) : [];

  return (
    <div className="min-h-screen bg-[#f8fafc] py-5 sm:py-6">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-5">
        <PageHeroHeader
          badge="ICC Rankings"
          title="ICC Cricket"
          accentWord="Rankings"
          subtitle="Men's & Women's team, batter, bowler and all-rounder standings across Test, ODI, T20I and WTC."
          rightSlot={
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1 bg-white/10 p-1 rounded-md border border-white/10">
                {[
                  { id: 'men', label: "Men's" },
                  { id: 'women', label: "Women's" },
                ].map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => {
                      setGender(g.id as GenderMode);
                      if (g.id === 'women' && group === 'wtc') setGroup('teams');
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${gender === g.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-300 hover:text-white hover:bg-white/10'
                      }`}
                  >
                    {g.label}
                  </button>
                ))}
              </div>

              {group !== 'wtc' && (
                <div className="inline-flex items-center gap-1 bg-white/10 p-1 rounded-md border border-white/10">
                  {(gender === 'men'
                    ? [
                      { id: 'tests', label: 'Test' },
                      { id: 'odis', label: 'ODI' },
                      { id: 't20s', label: 'T20I' },
                    ]
                    : [
                      { id: 'odis', label: 'ODI' },
                      { id: 't20s', label: 'T20I' },
                    ]
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFormat(f.id as FormatTab)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer transition ${format === f.id
                        ? 'bg-red-600 text-white shadow-xs'
                        : 'text-slate-300 hover:text-white hover:bg-white/10'
                        }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          }
          bottomSlot={
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                { id: 'teams', label: 'Teams' },
                { id: 'batsmen', label: 'Batsmen' },
                { id: 'bowlers', label: 'Bowlers' },
                { id: 'all-rounders', label: 'All-Rounders' },
                ...(gender === 'men' ? [{ id: 'wtc', label: 'WTC Standings' }] : []),
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setGroup(tab.id as GroupTab)}
                  className={`px-3.5 py-1.5 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition ${group === tab.id
                    ? 'bg-red-600 text-white shadow-xs'
                    : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          }
        />

        {/* Top 3 World Podium Cards */}
        {!loading && podiumRows.length > 0 && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {podiumRows.map((entry, idx) => {
              const isFirst = idx === 0;
              const badgeClass = isFirst
                ? 'bg-amber-400 text-slate-950'
                : idx === 1
                  ? 'bg-slate-200 text-slate-900'
                  : 'bg-orange-200 text-orange-950';

              const cardContent = (
                <div
                  className={`rounded-md p-4 sm:p-5 border transition-[box-shadow,border-color] duration-200 flex items-center justify-between gap-4 ${isFirst
                    ? 'bg-gradient-to-br from-[#0f172a] to-[#1e293b] text-white border-slate-700 shadow-md'
                    : 'bg-white text-gray-900 border-gray-200 hover:border-red-300 shadow-2xs hover:shadow-md'
                    }`}
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <span
                      className={`w-9 h-9 rounded-md flex items-center justify-center font-extrabold text-sm font-numeric shrink-0 ${badgeClass}`}
                    >
                      {isFirst ? <Crown className="w-4 h-4" /> : `#${entry.rank}`}
                    </span>
                    <div className="min-w-0">
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider block ${isFirst ? 'text-amber-300' : 'text-gray-400'
                          }`}
                      >
                        Rank #{entry.rank}
                      </span>
                      <p className="text-base font-extrabold truncate">
                        {group === 'teams' ? entry.team : entry.player}
                      </p>
                      <p className={`text-xs truncate ${isFirst ? 'text-slate-300' : 'text-gray-500'}`}>
                        {group === 'teams'
                          ? `${entry.matches || '—'} matches • ${entry.points || '—'} pts`
                          : `${entry.team || ''} • Best: ${entry.careerbestrating || '—'}`}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span
                      className={`text-2xl font-extrabold font-numeric block leading-none ${isFirst ? 'text-white' : 'text-red-600'
                        }`}
                    >
                      {entry.rating}
                    </span>
                    <span className={`text-[10px] font-bold uppercase ${isFirst ? 'text-slate-400' : 'text-gray-400'}`}>
                      Rating
                    </span>
                  </div>
                </div>
              );

              if (group === 'teams') {
                return (
                  <Link key={`${entry.tid || idx}`} to={entry.tid ? `/teams?tid=${entry.tid}` : '/teams'}>
                    {cardContent}
                  </Link>
                );
              }
              return (
                <button
                  key={`${entry.pid || idx}`}
                  type="button"
                  onClick={() =>
                    navigate(
                      buildPlayerProfilePath(entry.pid || 0, entry.player || 'Player', entry.team)
                    )
                  }
                  className="text-left cursor-pointer"
                >
                  {cardContent}
                </button>
              );
            })}
          </div>
        )}

        {/* Source & Refresh Metadata Bar (Issue 39) */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-gray-500 px-1">
          <span>
            Source: Official ICC Rankings feed · Refreshed periodically (cached up to 24h)
          </span>
          <span className="font-medium font-numeric">
            {(data as any)?.updated_date || (data as any)?.last_updated
              ? `Updated: ${(data as any).updated_date || (data as any).last_updated}`
              : `Format: ${group === 'wtc' ? 'ICC WTC' : `${gender === 'men' ? "Men's" : "Women's"} ${format.toUpperCase()}`} · IST`}
          </span>
        </div>

        {/* Full Standings Table */}
        <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
          {loading ? (
            <div className="p-6 space-y-3 animate-pulse">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="h-12 bg-gray-100 rounded-md" />
              ))}
            </div>
          ) : group === 'wtc' ? (
            <div>
              <div className="sm:hidden px-3.5 py-2 bg-slate-50 border-b border-gray-100 flex items-center justify-between text-[10.5px] font-semibold text-gray-500">
                <span>Sorted by PCT %</span>
                <span>Swipe for full table →</span>
              </div>
              <div className="overflow-x-auto touch-pan-x">
                <table className="w-full text-xs sm:text-sm text-left">
                  <thead className="bg-[#0f172a] text-slate-300 uppercase text-[10.5px]">
                    <tr>
                      <th className="py-3.5 px-3 sm:px-4 sticky left-0 bg-[#0f172a] z-10">Pos</th>
                      <th className="py-3.5 px-3 sm:px-4 sticky left-11 bg-[#0f172a] z-10 shadow-[1px_0_0_0_rgba(255,255,255,0.08)]">Team</th>
                      <th className="py-3.5 px-3 text-right">PCT %</th>
                      <th className="py-3.5 px-3 text-right">Pts</th>
                      <th className="py-3.5 px-3 text-right">Mat</th>
                      <th className="py-3.5 px-3 text-right">Won</th>
                      <th className="py-3.5 px-3 text-right">Lost</th>
                      <th className="py-3.5 px-3 text-right">Draw</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {wtcRows.map((row) => (
                      <tr key={row.team_id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-3 sm:px-4 font-extrabold text-gray-900 font-numeric sticky left-0 bg-white z-10">#{row.rank}</td>
                        <td className="py-3.5 px-3 sm:px-4 font-bold text-gray-900 sticky left-11 bg-white z-10 shadow-[1px_0_0_0_rgba(229,231,235,0.8)] whitespace-nowrap">
                          <Link
                            to={`/teams?tid=${row.team_id}`}
                            className="hover:text-red-600 transition inline-flex items-center gap-2"
                          >
                            <Trophy className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>{row.team_name}</span>
                          </Link>
                        </td>
                        <td className="py-3.5 px-3 text-right font-numeric font-extrabold text-red-600 whitespace-nowrap">{row.pct}%</td>
                        <td className="py-3.5 px-3 text-right font-numeric font-bold whitespace-nowrap">{row.points}</td>
                        <td className="py-3.5 px-3 text-right font-numeric whitespace-nowrap">{row.total_match}</td>
                        <td className="py-3.5 px-3 text-right font-numeric text-emerald-700 font-bold whitespace-nowrap">{row.win}</td>
                        <td className="py-3.5 px-3 text-right font-numeric text-rose-600 whitespace-nowrap">{row.loss}</td>
                        <td className="py-3.5 px-3 text-right font-numeric text-gray-500 whitespace-nowrap">{row.drawn}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : rows.length === 0 ? (
            <div className="p-12 text-center text-sm text-gray-500">
              No ranking data available for this format combination.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs sm:text-sm text-left">
                <thead className="bg-[#0f172a] text-slate-300 uppercase text-[10.5px]">
                  <tr>
                    <th className="py-3.5 px-4 w-16">Rank</th>
                    <th className="py-3.5 px-4">{group === 'teams' ? 'Team' : 'Player'}</th>
                    {group !== 'teams' && <th className="py-3.5 px-4">Team</th>}
                    {group === 'teams' && <th className="py-3.5 px-3 text-right">Matches</th>}
                    {group === 'teams' && <th className="py-3.5 px-3 text-right">Points</th>}
                    <th className="py-3.5 px-4 text-right">Rating</th>
                    {group !== 'teams' && <th className="py-3.5 px-4 hidden sm:table-cell">Career Best</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {rows.map((entry, idx) => (
                    <tr key={`${entry.pid || entry.tid || idx}`} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-3 px-4 font-extrabold text-gray-900 font-numeric">#{entry.rank}</td>
                      <td className="py-3 px-4">
                        {group === 'teams' ? (
                          <Link
                            to={entry.tid ? `/teams?tid=${entry.tid}` : '/teams'}
                            className="font-bold text-gray-900 hover:text-red-600 inline-flex items-center gap-2.5 group"
                          >
                            {entry.logo_url ? (
                              <img src={entry.logo_url} alt={entry.team} className="w-6 h-6 object-contain rounded" />
                            ) : (
                              <Shield className="w-4 h-4 text-gray-400" />
                            )}
                            <span>{entry.team}</span>
                            <ChevronRight className="w-3.5 h-3.5 text-gray-300 group-hover:text-red-500" />
                          </Link>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                buildPlayerProfilePath(
                                  entry.pid || 0,
                                  entry.player || 'Player',
                                  entry.team
                                )
                              )
                            }
                            className="font-bold text-gray-900 hover:text-red-600 cursor-pointer text-left transition"
                          >
                            {entry.player}
                          </button>
                        )}
                      </td>
                      {group !== 'teams' && (
                        <td className="py-3 px-4 font-bold text-gray-600">{entry.team}</td>
                      )}
                      {group === 'teams' && (
                        <td className="py-3 px-3 text-right font-numeric text-gray-600">{entry.matches ?? '—'}</td>
                      )}
                      {group === 'teams' && (
                        <td className="py-3 px-3 text-right font-numeric text-gray-700">{entry.points ?? '—'}</td>
                      )}
                      <td className="py-3 px-4 text-right font-extrabold text-red-600 font-numeric">
                        {entry.rating}
                      </td>
                      {group !== 'teams' && (
                        <td className="py-3 px-4 text-xs text-gray-500 hidden sm:table-cell">
                          {entry.careerbestrating || '—'}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
