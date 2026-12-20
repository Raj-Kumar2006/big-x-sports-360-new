import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSun,
  MapPin,
  Sun,
  Trophy,
} from '../common/icons';
import {
  formatMatchDate,
  getMatchStatistics,
  getTeamMatches,
  getVenueWeather,
  type VenueWeatherData,
} from '../../services/cricketApi';
import TeamFlag from '../common/TeamFlag';
import type { SquadPlayer } from '../../types';

interface MatchInfoTabPanelProps {
  matchId: string | number;
  match: any;
  isUpcoming: boolean;
  upcomingTiming: {
    date: string;
    relativeDate: string;
    time: string;
    fullIst: string;
  };
  teamASquads: SquadPlayer[];
  teamBSquads: SquadPlayer[];
  teamAPlaying11: SquadPlayer[];
  teamBPlaying11: SquadPlayer[];
  manOfTheMatch?: any;
  onOpenPlayerStats: (id: number | string, name: string) => void;
}

interface RecentFormEntry {
  matchId: number | string;
  outcome: 'W' | 'L' | 'D';
  opponent: string;
  resultText: string;
  format: string;
}

function formatSquadRole(p: SquadPlayer): string {
  const role = (p.role || '').toLowerCase();
  const isWk = p.is_keeper || role === 'wk';
  const base =
    role === 'bat'
      ? 'Bat'
      : role === 'bowl'
        ? 'Bowl'
        : role === 'all'
          ? 'All'
          : role === 'wk'
            ? 'Wk'
            : p.role || 'Player';
  if (role === 'bat' && isWk) return 'Bat & Wk';
  if (p.is_captain && isWk && base !== 'Wk') return `${base} & Wk (C)`;
  if (p.is_captain) return `${base} (C)`;
  if (isWk && base !== 'Wk') return `${base} & Wk`;
  return base;
}

function summarizeRecentForm(items: any[], teamId: number | string): RecentFormEntry[] {
  const tid = Number(teamId);
  if (!tid || !Array.isArray(items)) return [];

  const completed = items
    .filter((m) => Number(m?.status) === 2)
    .sort((a, b) => Number(b?.timestamp_start || 0) - Number(a?.timestamp_start || 0))
    .slice(0, 5);

  return completed.map((m) => {
    const winId = Number(m?.winning_team_id || 0);
    const outcome: 'W' | 'L' | 'D' =
      winId === 0 ? 'D' : winId === tid ? 'W' : 'L';
    const isTeamA = Number(m?.teama?.team_id) === tid;
    const opp = isTeamA
      ? m?.teamb?.short_name || m?.teamb?.name || 'OPP'
      : m?.teama?.short_name || m?.teama?.name || 'OPP';
    return {
      matchId: m.match_id,
      outcome,
      opponent: opp,
      resultText: m.result || m.status_note || 'Completed',
      format: m.format_str || '',
    };
  });
}

export default function MatchInfoTabPanel({
  matchId,
  match,
  isUpcoming,
  upcomingTiming,
  teamASquads,
  teamBSquads,
  teamAPlaying11,
  teamBPlaying11,
  manOfTheMatch,
  onOpenPlayerStats,
}: MatchInfoTabPanelProps) {
  const [venueStats, setVenueStats] = useState<any>(null);
  const [venueWeather, setVenueWeather] = useState<VenueWeatherData | null>(null);
  const [teamAMatches, setTeamAMatches] = useState<any[]>([]);
  const [teamBMatches, setTeamBMatches] = useState<any[]>([]);
  const [loadingExtras, setLoadingExtras] = useState(true);
  const [showFullSquads, setShowFullSquads] = useState(false);
  const [expandedFormTeam, setExpandedFormTeam] = useState<'a' | 'b' | null>(null);

  const teamAId = match?.teama?.team_id;
  const teamBId = match?.teamb?.team_id;
  const venueCity = match?.venue?.location || match?.venue?.name || '';
  const venueCountry = match?.venue?.country || '';

  useEffect(() => {
    let active = true;
    setLoadingExtras(true);

    const reqs: Promise<any>[] = [getMatchStatistics(matchId)];
    if (teamAId) reqs.push(getTeamMatches(teamAId, 1, 20));
    if (teamBId) reqs.push(getTeamMatches(teamBId, 1, 20));
    if (venueCity && Number(match?.status) !== 2) {
      reqs.push(getVenueWeather(venueCity, venueCountry));
    }

    Promise.allSettled(reqs)
      .then((results) => {
        if (!active) return;
        const statsRes = results[0];
        if (statsRes?.status === 'fulfilled') {
          setVenueStats(statsRes.value?.venue_stats || null);
        }
        let cursor = 1;
        if (teamAId) {
          const resA = results[cursor++];
          if (resA?.status === 'fulfilled') setTeamAMatches(resA.value?.items || []);
        }
        if (teamBId) {
          const resB = results[cursor++];
          if (resB?.status === 'fulfilled') setTeamBMatches(resB.value?.items || []);
        }
        if (venueCity && Number(match?.status) !== 2) {
          const wxRes = results[cursor];
          if (wxRes?.status === 'fulfilled' && wxRes.value) {
            setVenueWeather(wxRes.value);
          }
        }
      })
      .finally(() => {
        if (active) setLoadingExtras(false);
      });

    return () => {
      active = false;
    };
  }, [matchId, teamAId, teamBId, venueCity, venueCountry, match?.status]);

  const avgInnings: any[] = Array.isArray(venueStats?.average_score_for_venue)
    ? venueStats.average_score_for_venue
    : [];
  const inn1 = avgInnings.find((i) => String(i.inningnumber) === '1') || avgInnings[0] || null;
  const inn2 = avgInnings.find((i) => String(i.inningnumber) === '2') || avgInnings[1] || null;

  const pitchData = match?.pitch && typeof match.pitch === 'object' ? match.pitch : null;
  const weatherData = match?.weather && typeof match.weather === 'object' ? match.weather : null;

  const formA = useMemo(() => summarizeRecentForm(teamAMatches, teamAId), [teamAMatches, teamAId]);
  const formB = useMemo(() => summarizeRecentForm(teamBMatches, teamBId), [teamBMatches, teamBId]);

  const h2hSummary = useMemo(() => {
    const idA = Number(teamAId || 0);
    const idB = Number(teamBId || 0);
    if (!idA || !idB) return null;

    const seen = new Map<number, any>();
    for (const m of [...teamAMatches, ...teamBMatches]) {
      if (Number(m?.status) !== 2) continue;
      const ma = Number(m?.teama?.team_id);
      const mb = Number(m?.teamb?.team_id);
      if ((ma === idA && mb === idB) || (ma === idB && mb === idA)) {
        seen.set(Number(m.match_id), m);
      }
    }
    if (seen.size === 0) return null;
    let winsA = 0;
    let winsB = 0;
    let draws = 0;
    seen.forEach((m) => {
      const w = Number(m?.winning_team_id || 0);
      if (w === idA) winsA++;
      else if (w === idB) winsB++;
      else draws++;
    });
    return { total: seen.size, winsA, winsB, draws };
  }, [teamAMatches, teamBMatches, teamAId, teamBId]);

  const hasTwoTeamSeriesSchedule = useMemo(() => {
    const cid = Number(match?.competition?.cid || 0);
    const idA = Number(teamAId || 0);
    const idB = Number(teamBId || 0);
    if (!cid || !idA || !idB) return false;
    const otherMatches = new Set<number>();
    for (const m of [...teamAMatches, ...teamBMatches]) {
      if (Number(m?.competition?.cid) !== cid) continue;
      const ma = Number(m?.teama?.team_id);
      const mb = Number(m?.teamb?.team_id);
      if ((ma === idA && mb === idB) || (ma === idB && mb === idA)) {
        const mid = Number(m?.match_id);
        if (mid && mid !== Number(matchId)) otherMatches.add(mid);
      }
    }
    return otherMatches.size > 0;
  }, [teamAMatches, teamBMatches, match?.competition?.cid, teamAId, teamBId, matchId]);

  const hasConfirmedXI = teamAPlaying11.length > 0 || teamBPlaying11.length > 0;
  const displayListA = teamAPlaying11.length > 0 ? teamAPlaying11 : teamASquads;
  const displayListB = teamBPlaying11.length > 0 ? teamBPlaying11 : teamBSquads;
  const maxSquadRows = Math.max(displayListA.length, displayListB.length);
  const visibleRows = showFullSquads ? maxSquadRows : Math.min(5, maxSquadRows);

  const shortA = match?.teama?.short_name || match?.teama?.name || 'Team A';
  const shortB = match?.teamb?.short_name || match?.teamb?.name || 'Team B';

  return (
    <div className="space-y-4">
      {/* 1. Key-Value Match Details Table */}
      <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
        <div className="divide-y divide-gray-100 text-xs sm:text-[13px]">
          <div className="grid grid-cols-12 px-4 py-3 gap-2 items-center">
            <span className="col-span-4 sm:col-span-3 text-gray-500 font-medium">Date &amp; Time</span>
            <span className="col-span-8 sm:col-span-9 text-gray-950 font-semibold font-numeric">
              {upcomingTiming.fullIst || formatMatchDate(match.date_start) || 'To be announced'}
            </span>
          </div>

          <div className="grid grid-cols-12 px-4 py-3 gap-2 items-start">
            <span className="col-span-4 sm:col-span-3 text-gray-500 font-medium">Venue</span>
            <span className="col-span-8 sm:col-span-9 text-gray-950 font-semibold leading-snug">
              {match.venue?.name || 'Cricket Ground'}
              {match.venue?.location ? `, ${match.venue.location}` : ''}
            </span>
          </div>

          <div className="grid grid-cols-12 px-4 py-3 gap-2 items-start">
            <span className="col-span-4 sm:col-span-3 text-gray-500 font-medium">Match</span>
            <div className="col-span-8 sm:col-span-9 space-y-0.5">
              <p className="text-gray-950 font-semibold leading-snug">
                {match.subtitle ? `${match.subtitle}, ` : ''}
                {match.competition?.title || 'Cricket Series'}
              </p>
              {match.competition?.cid && (
                <div className="flex items-center gap-3 text-[11.5px] font-bold text-blue-600 pt-0.5">
                  {hasTwoTeamSeriesSchedule && teamAId && teamBId && (
                    <Link
                      to={`/series?cid=${match.competition.cid}&teams=${teamAId},${teamBId}&tab=matches`}
                      className="hover:underline"
                    >
                      Schedule ›
                    </Link>
                  )}
                  <Link
                    to={`/series?cid=${match.competition.cid}&tab=stats`}
                    className="hover:underline"
                  >
                    Stats ›
                  </Link>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-12 px-4 py-3 gap-2 items-center">
            <span className="col-span-4 sm:col-span-3 text-gray-500 font-medium">Toss</span>
            <span className="col-span-8 sm:col-span-9 text-gray-950 font-semibold">
              {match.toss?.text || (isUpcoming ? 'Toss yet to take place' : 'Not available')}
            </span>
          </div>

          {(match.umpires || match.referee) && (
            <div className="grid grid-cols-12 px-4 py-3 gap-2 items-start">
              <span className="col-span-4 sm:col-span-3 text-gray-500 font-medium">Officials</span>
              <span className="col-span-8 sm:col-span-9 text-gray-700 font-medium leading-snug">
                {[match.umpires, match.referee ? `Referee: ${match.referee}` : '']
                  .filter(Boolean)
                  .join(' • ')}
              </span>
            </div>
          )}
        </div>
      </div>

      {/* 2. Venue & Pitch Insights (Strictly Real API Data) */}
      {(pitchData || inn1 || inn2 || venueStats?.highest_total) && (
        <div className="bg-white border border-gray-200 rounded-md p-4 space-y-3.5 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-gray-950 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-red-600" />
              <span>Pitch &amp; Venue Insights</span>
            </h3>
            {venueStats?.highest_total?.score && (
              <span className="text-[11px] font-numeric text-gray-500">
                High: <strong className="text-gray-900">{venueStats.highest_total.score}</strong>
                {venueStats?.lowest_total?.score && (
                  <>
                    {' · '}Low: <strong className="text-gray-900">{venueStats.lowest_total.score}</strong>
                  </>
                )}
              </span>
            )}
          </div>

          {pitchData && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {pitchData.pitch_condition && (
                <div className="bg-gray-50 border border-gray-200/80 rounded-md px-3 py-2 flex items-center justify-between">
                  <span className="text-gray-500">Pitch</span>
                  <span className="font-bold text-gray-900">{pitchData.pitch_condition}</span>
                </div>
              )}
              {pitchData.batting_condition && (
                <div className="bg-gray-50 border border-gray-200/80 rounded-md px-3 py-2 flex items-center justify-between">
                  <span className="text-gray-500">Batting</span>
                  <span className="font-bold text-gray-900">{pitchData.batting_condition}</span>
                </div>
              )}
              {pitchData.pace_bowling_condition && (
                <div className="bg-gray-50 border border-gray-200/80 rounded-md px-3 py-2 flex items-center justify-between">
                  <span className="text-gray-500">Pace Bowling</span>
                  <span className="font-bold text-gray-900">{pitchData.pace_bowling_condition}</span>
                </div>
              )}
              {pitchData.spine_bowling_condition && (
                <div className="bg-gray-50 border border-gray-200/80 rounded-md px-3 py-2 flex items-center justify-between">
                  <span className="text-gray-500">Spin Bowling</span>
                  <span className="font-bold text-gray-900">{pitchData.spine_bowling_condition}</span>
                </div>
              )}
            </div>
          )}

          {(inn1 || inn2) && (
            <div className="space-y-2">
              <div className="text-[10px] font-bold uppercase tracking-widest text-gray-400 text-center">
                Venue Stats
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {[
                  { label: '1st Innings', stat: inn1 },
                  { label: '2nd Innings', stat: inn2 },
                ]
                  .filter((x) => Boolean(x.stat))
                  .map(({ label, stat }) => (
                    <div
                      key={label}
                      className="bg-gray-50/90 border border-gray-200/80 rounded-md px-3.5 py-2.5 flex items-center justify-between gap-3 font-numeric"
                    >
                      <span className="text-xs font-extrabold text-gray-900 shrink-0">{label}</span>
                      <div className="grid grid-cols-3 gap-3 text-center flex-1 max-w-[220px]">
                        <div>
                          <div className="text-sm font-extrabold text-gray-950">{stat.avgruns ?? '—'}</div>
                          <div className="text-[10px] text-gray-500">Avg Runs</div>
                        </div>
                        <div>
                          <div className="text-sm font-extrabold text-gray-950">{stat.avgwickets ?? '—'}</div>
                          <div className="text-[10px] text-gray-500">Avg Wkts</div>
                        </div>
                        <div>
                          <div className="text-sm font-extrabold text-gray-950">{stat.avgstrike ?? '—'}</div>
                          <div className="text-[10px] text-gray-500">Avg SR</div>
                        </div>
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* 3. Weather Update (Live Venue Forecast via EntitySport or Open-Meteo) */}
      {(() => {
        const hasEsWeather = Boolean(
          weatherData && (weatherData.temp || weatherData.weather || weatherData.weather_desc)
        );
        const resolvedWx: VenueWeatherData | null = hasEsWeather
          ? {
              locationLabel: [match.venue?.location, match.venue?.country].filter(Boolean).join(', ') || 'Match Venue',
              tempC: Number(weatherData.temp || 0),
              condition: weatherData.weather_desc || weatherData.weather || 'Clear',
              iconType: /rain|shower/i.test(String(weatherData.weather_desc || weatherData.weather))
                ? 'rain'
                : /mist|fog/i.test(String(weatherData.weather_desc || weatherData.weather))
                  ? 'fog'
                  : /cloud/i.test(String(weatherData.weather_desc || weatherData.weather))
                    ? 'cloud-sun'
                    : 'sun',
              cloudsPct: weatherData.clouds !== undefined ? Number(weatherData.clouds) : undefined,
              windKmph: weatherData.wind_speed !== undefined ? Number(weatherData.wind_speed) : undefined,
              updatedAtLabel: upcomingTiming.time || 'Live',
            }
          : venueWeather;

        if (!resolvedWx) return null;

        const WeatherIcon =
          resolvedWx.iconType === 'sun'
            ? Sun
            : resolvedWx.iconType === 'fog'
              ? CloudFog
              : resolvedWx.iconType === 'rain'
                ? CloudRain
                : resolvedWx.iconType === 'storm'
                  ? CloudLightning
                  : resolvedWx.iconType === 'cloud'
                    ? Cloud
                    : CloudSun;

        const cityCommaIdx = resolvedWx.locationLabel.indexOf(',');
        const cityPart =
          cityCommaIdx > -1 ? resolvedWx.locationLabel.slice(0, cityCommaIdx + 1) : resolvedWx.locationLabel;
        const countryPart =
          cityCommaIdx > -1 ? resolvedWx.locationLabel.slice(cityCommaIdx + 1).trim() : '';

        return (
          <div className="bg-white border border-gray-200 rounded-md overflow-hidden shadow-xs">
            <div className="px-4 py-2 bg-[#eef5fc] border-b border-[#dbe9f7] flex items-center justify-between">
              <span className="text-xs sm:text-sm font-extrabold text-gray-900">Weather Update</span>
            </div>
            <div className="bg-gradient-to-r from-[#0e4d92] via-[#135aa6] to-[#0f4f94] text-white grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-white/15 font-numeric">
              <div className="px-4 py-3 flex flex-col justify-center min-w-0">
                <div className="text-xs sm:text-[13px] truncate">
                  <span className="font-extrabold text-white">{cityPart}</span>
                  {countryPart && (
                    <span className="font-medium text-sky-100/85"> {countryPart}</span>
                  )}
                </div>
                <div className="text-[10.5px] text-sky-100/80 mt-0.5 font-medium">
                  Updated: {resolvedWx.updatedAtLabel}
                </div>
              </div>

              <div className="px-4 py-3 flex items-center justify-start sm:justify-center gap-2">
                <WeatherIcon className="w-5 h-5 text-sky-200 shrink-0" />
                <span className="text-xs sm:text-sm font-extrabold whitespace-nowrap">
                  {resolvedWx.tempC}°C · <span className="font-semibold">{resolvedWx.condition}</span>
                </span>
              </div>

              <div className="px-4 py-3 flex flex-col items-start sm:items-center justify-center">
                <span className="text-xs sm:text-sm font-extrabold">
                  {resolvedWx.cloudsPct !== undefined ? `${resolvedWx.cloudsPct}%` : '—'}
                </span>
                <span className="text-[10.5px] text-sky-100/80 font-medium">Clouds</span>
              </div>

              <div className="px-4 py-3 flex flex-col items-start sm:items-center justify-center">
                <span className="text-xs sm:text-sm font-extrabold">
                  {resolvedWx.windKmph !== undefined ? (
                    <>
                      {resolvedWx.windKmph}{' '}
                      <span className="text-xs font-semibold text-sky-100/90">kmph</span>
                    </>
                  ) : (
                    '—'
                  )}
                </span>
                <span className="text-[10.5px] text-sky-100/80 font-medium">Wind</span>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 4. Side-by-Side Squads Preview */}
      <div className="bg-white border border-gray-200 rounded-md p-4 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-extrabold text-gray-950">Squads</h3>
            {!hasConfirmedXI ? (
              <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10.5px] font-bold">
                Playing XI to be announced
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10.5px] font-bold">
                Playing XI Announced
              </span>
            )}
          </div>
        </div>

        {maxSquadRows === 0 ? (
          <p className="text-xs text-gray-500 py-4 text-center">
            Squads will be updated here once officially announced.
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between py-2 border-b border-gray-100">
              <div className="flex items-center gap-2">
                <TeamFlag
                  teamName={match.teama?.name}
                  shortName={match.teama?.short_name}
                  logoUrl={match.teama?.logo_url}
                  size="sm"
                />
                <span className="text-xs font-extrabold text-gray-900">{shortA}</span>
              </div>
              <span className="text-[10px] font-extrabold text-gray-400 uppercase tracking-widest">
                VS
              </span>
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold text-gray-900">{shortB}</span>
                <TeamFlag
                  teamName={match.teamb?.name}
                  shortName={match.teamb?.short_name}
                  logoUrl={match.teamb?.logo_url}
                  size="sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 divide-x divide-gray-100">
              <div className="divide-y divide-gray-100 pr-2.5">
                {Array.from({ length: visibleRows }).map((_, idx) => {
                  const p = displayListA[idx];
                  if (!p) return <div key={`a-empty-${idx}`} className="h-[46px]" />;
                  return (
                    <button
                      key={p.player_id || idx}
                      type="button"
                      onClick={() => onOpenPlayerStats(p.player_id, p.name)}
                      className="w-full py-2 text-left cursor-pointer group block"
                    >
                      <div className="text-xs sm:text-[13px] font-bold text-blue-600 group-hover:text-red-600 truncate transition-colors">
                        {p.name}
                      </div>
                      <div className="text-[10.5px] text-gray-500 font-medium">
                        {formatSquadRole(p)}
                      </div>
                    </button>
                  );
                })}
              </div>

              <div className="divide-y divide-gray-100 pl-2.5 text-right">
                {Array.from({ length: visibleRows }).map((_, idx) => {
                  const p = displayListB[idx];
                  if (!p) return <div key={`b-empty-${idx}`} className="h-[46px]" />;
                  return (
                    <button
                      key={p.player_id || idx}
                      type="button"
                      onClick={() => onOpenPlayerStats(p.player_id, p.name)}
                      className="w-full py-2 text-right cursor-pointer group block"
                    >
                      <div className="text-xs sm:text-[13px] font-bold text-blue-600 group-hover:text-red-600 truncate transition-colors">
                        {p.name}
                      </div>
                      <div className="text-[10.5px] text-gray-500 font-medium">
                        {formatSquadRole(p)}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {maxSquadRows > 5 && (
              <div className="pt-1 flex justify-center">
                <button
                  type="button"
                  onClick={() => setShowFullSquads((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-md border border-gray-300 bg-white hover:bg-gray-50 text-xs font-bold text-gray-800 transition cursor-pointer"
                >
                  <span>{showFullSquads ? 'Show Less' : 'Full Squads'}</span>
                  {showFullSquads ? (
                    <ChevronUp className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            )}
          </>
        )}
      </div>

      {/* 5. Head-to-Head (Only When Recent Completed Meetings Found) */}
      {h2hSummary && h2hSummary.total > 0 && (
        <div className="bg-white border border-gray-200 rounded-md p-4 shadow-xs space-y-3">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-extrabold text-gray-950">Head To Head</h3>
            <span className="text-[11px] text-gray-500 font-medium">
              (Last {h2hSummary.total} recent meetings)
            </span>
          </div>
          <div className="flex items-center justify-around py-2 bg-gray-50/80 border border-gray-200/80 rounded-md">
            <div className="flex items-center gap-2">
              <TeamFlag
                teamName={match.teama?.name}
                shortName={match.teama?.short_name}
                logoUrl={match.teama?.logo_url}
                size="sm"
              />
              <span className="text-xs font-extrabold text-gray-900">{shortA}</span>
            </div>
            <div className="text-base sm:text-lg font-black text-gray-950 font-numeric">
              {h2hSummary.winsA} <span className="text-gray-400 font-bold mx-1">–</span> {h2hSummary.winsB}
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-extrabold text-gray-900">{shortB}</span>
              <TeamFlag
                teamName={match.teamb?.name}
                shortName={match.teamb?.short_name}
                logoUrl={match.teamb?.logo_url}
                size="sm"
              />
            </div>
          </div>
        </div>
      )}

      {/* 6. Team Form (Last 5 Completed Matches from API) */}
      {(loadingExtras || formA.length > 0 || formB.length > 0) && (
        <div className="bg-white border border-gray-200 rounded-md p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-extrabold text-gray-950">Team Form</h3>
            <span className="text-[11px] text-gray-500 font-medium">
              (Recent 5 matches, Latest first)
            </span>
          </div>

          {loadingExtras && formA.length === 0 && formB.length === 0 ? (
            <div className="space-y-2 animate-pulse">
              <div className="h-11 bg-gray-100 rounded-md" />
              <div className="h-11 bg-gray-100 rounded-md" />
            </div>
          ) : (
            <div className="divide-y divide-gray-100">
              {[
                { key: 'a' as const, team: match.teama, entries: formA },
                { key: 'b' as const, team: match.teamb, entries: formB },
              ]
                .filter((row) => row.entries.length > 0)
                .map((row) => {
                  const isExpanded = expandedFormTeam === row.key;
                  return (
                    <div key={row.key} className="py-2.5 first:pt-1 last:pb-1">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFormTeam((prev) => (prev === row.key ? null : row.key))
                        }
                        className="w-full flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <TeamFlag
                            teamName={row.team?.name}
                            shortName={row.team?.short_name}
                            logoUrl={row.team?.logo_url}
                            size="sm"
                          />
                          <span className="text-xs sm:text-sm font-bold text-gray-900 truncate">
                            {row.team?.name || row.team?.short_name}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {row.entries.map((entry, idx) => (
                            <span
                              key={entry.matchId || idx}
                              title={`vs ${entry.opponent}: ${entry.resultText}`}
                              className={`w-6 h-6 rounded-[4px] inline-flex items-center justify-center text-[11px] font-extrabold font-numeric ${
                                entry.outcome === 'W'
                                  ? 'bg-[#0f7b3f] text-white'
                                  : entry.outcome === 'L'
                                    ? 'bg-red-600 text-white'
                                    : 'bg-gray-200 text-gray-700'
                              }`}
                            >
                              {entry.outcome}
                            </span>
                          ))}
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-gray-400 ml-1" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-gray-400 ml-1" />
                          )}
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="mt-2.5 pl-7 space-y-1.5">
                          {row.entries.map((entry, idx) => (
                            <div
                              key={entry.matchId || idx}
                              className="flex items-center justify-between gap-2 text-[11.5px] bg-gray-50 border border-gray-200/70 rounded-md px-2.5 py-1.5"
                            >
                              <span className="font-bold text-gray-800 truncate">
                                vs {entry.opponent}
                                {entry.format ? ` (${entry.format})` : ''}
                              </span>
                              <span className="text-gray-600 truncate text-right">
                                {entry.resultText}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      )}

      {/* 7. Player of the Match (Completed Matches Only) */}
      {manOfTheMatch &&
        !Array.isArray(manOfTheMatch) &&
        typeof manOfTheMatch === 'object' &&
        manOfTheMatch.name && (
          <div className="bg-gradient-to-r from-amber-50 to-amber-100/40 border border-amber-200/90 p-4 rounded-md flex items-center justify-between">
            <div>
              <span className="text-amber-800 block mb-0.5 font-extrabold uppercase text-[10px] tracking-wider">
                Player of the Match
              </span>
              <button
                type="button"
                onClick={() =>
                  onOpenPlayerStats(manOfTheMatch.player_id || 0, manOfTheMatch.name)
                }
                className="text-gray-900 font-extrabold text-base hover:text-red-600 hover:underline cursor-pointer"
              >
                {manOfTheMatch.name}
              </button>
              {manOfTheMatch.note && (
                <span className="text-xs text-gray-600 ml-2 font-medium">
                  ({manOfTheMatch.note})
                </span>
              )}
            </div>
            <Trophy className="w-8 h-8 text-amber-500" />
          </div>
        )}
    </div>
  );
}
