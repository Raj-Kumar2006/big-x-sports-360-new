import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import {
  Award,
  Calendar,
  ExternalLink,
  MapPin,
  ShieldAlert,
  Target,
  TrendingUp,
  User,
} from '../components/common/icons';
import { getPlayerCareerStats, getPlayerProfile } from '../services/cricketApi';
import SmartLink from '../components/common/SmartLink';
import TeamFlag from '../components/common/TeamFlag';
import type {
  PlayerCareerData,
  PlayerCareerStatsFormat,
  PlayerProfileResponse,
} from '../types';

const FORMAT_TABS = [
  { key: 'test', label: 'Test', short: 'TEST' },
  { key: 'odi', label: 'ODI', short: 'ODI' },
  { key: 't20i', label: 'T20I', short: 'T20I' },
  { key: 't20', label: 'T20', short: 'T20' },
  { key: 'ipl', label: 'IPL', short: 'IPL' },
  { key: 'lista', label: 'List A', short: 'LIST A' },
];

const INTL_KEYS = ['test', 'odi', 't20i'] as const;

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
      return role || '';
  }
}

function formatBirthdateWithAge(raw?: string): string {
  if (!raw) return '';
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return raw;
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  const birth = new Date(year, month, day);
  if (Number.isNaN(birth.getTime())) return raw;

  const formatted = birth.toLocaleDateString('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const now = new Date();
  let age = now.getFullYear() - year;
  const mDiff = now.getMonth() - month;
  if (mDiff < 0 || (mDiff === 0 && now.getDate() < day)) {
    age -= 1;
  }
  return age > 0 && age < 90 ? `${formatted} (${age} yrs)` : formatted;
}

function hasAnyBatting(stat?: PlayerCareerStatsFormat): boolean {
  return Boolean(stat && Number(stat.matches || 0) > 0);
}

function hasAnyBowling(stat?: PlayerCareerStatsFormat): boolean {
  return Boolean(stat && Number(stat.innings || 0) > 0);
}

function parseNumericScore(raw?: number | string): number {
  if (raw === undefined || raw === null) return 0;
  const m = String(raw).match(/\d+/);
  return m ? Number(m[0]) : 0;
}

export default function PlayerDetailPage() {
  const { playerId } = useParams<{ playerId?: string }>();
  const [searchParams] = useSearchParams();

  const queryName = (searchParams.get('name') || '').trim();
  const queryTeam = (searchParams.get('team') || '').trim();
  const rawId = (playerId || '').trim();
  const numericId = Number(rawId);
  const parsedId = Number.isFinite(numericId) && numericId > 0 ? numericId : 0;

  const [data, setData] = useState<PlayerCareerData | null>(null);
  const [profileInfo, setProfileInfo] = useState<PlayerProfileResponse | null>(null);
  const [loading, setLoading] = useState(() => Boolean(parsedId || queryName));
  const [activeFormat, setActiveFormat] = useState('odi');

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, [rawId, queryName]);

  useEffect(() => {
    let isMounted = true;

    const loadPlayer = async () => {
      if (!parsedId && !queryName) {
        if (!isMounted) return;
        setData(null);
        setProfileInfo(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      setProfileInfo(null);

      try {
        const [statsOutcome, profileOutcome] = await Promise.allSettled([
          getPlayerCareerStats(parsedId || 0, queryName || undefined),
          parsedId > 0 ? getPlayerProfile(parsedId) : Promise.resolve(null),
        ]);
        if (!isMounted) return;
        const res = statsOutcome.status === 'fulfilled' ? statsOutcome.value : null;
        const prof = profileOutcome.status === 'fulfilled' ? profileOutcome.value : null;
        setData(res);
        setProfileInfo(prof);

        const preferredOrder = ['odi', 't20i', 'test', 't20', 'ipl', 'lista'];
        const firstAvailable = preferredOrder.find(
          (fmt) => hasAnyBatting(res?.batting?.[fmt]) || hasAnyBowling(res?.bowling?.[fmt])
        );
        if (firstAvailable) {
          setActiveFormat(firstAvailable);
        }
      } catch {
        if (!isMounted) return;
        setData(null);
      } finally {
        if (isMounted) setLoading(false);
      }
    };

    void loadPlayer();

    return () => {
      isMounted = false;
    };
  }, [parsedId, queryName]);

  const player = profileInfo?.player || data?.player;
  const displayName = player?.title || queryName || 'Player Profile';
  const displayTeam = player?.nationality || player?.country || queryTeam;
  const roleLabel = formatRoleLabel(player?.playing_role);

  const injuryObj =
    profileInfo?.injury && !Array.isArray(profileInfo.injury)
      ? profileInfo.injury
      : Array.isArray(profileInfo?.injury) && profileInfo.injury.length > 0
        ? profileInfo.injury[0]
        : null;

  const availableBattingRows = useMemo(
    () =>
      FORMAT_TABS.filter((fmt) => hasAnyBatting(data?.batting?.[fmt.key])).map((fmt) => ({
        ...fmt,
        stats: data!.batting[fmt.key],
      })),
    [data]
  );

  const availableBowlingRows = useMemo(
    () =>
      FORMAT_TABS.filter((fmt) => hasAnyBowling(data?.bowling?.[fmt.key])).map((fmt) => ({
        ...fmt,
        stats: data!.bowling[fmt.key],
      })),
    [data]
  );

  const formatAvailability = useMemo(() => {
    const map: Record<string, boolean> = {};
    for (const fmt of FORMAT_TABS) {
      map[fmt.key] =
        hasAnyBatting(data?.batting?.[fmt.key]) || hasAnyBowling(data?.bowling?.[fmt.key]);
    }
    return map;
  }, [data]);

  // Compute clean non-overlapping International snapshot (Test + ODI + T20I)
  const heroSnapshot = useMemo(() => {
    let intlMatches = 0;
    let intlRuns = 0;
    let intlWickets = 0;
    let hasIntl = false;

    for (const key of INTL_KEYS) {
      const bat = data?.batting?.[key];
      const bowl = data?.bowling?.[key];
      if (hasAnyBatting(bat) || hasAnyBowling(bowl)) {
        hasIntl = true;
        intlMatches += Number(bat?.matches || bowl?.matches || 0);
        intlRuns += Number(bat?.runs || 0);
        intlWickets += Number(bowl?.wickets || 0);
      }
    }

    if (hasIntl && intlMatches > 0) {
      return {
        label: 'International',
        items: [
          { label: 'Matches', value: intlMatches.toLocaleString('en-IN') },
          { label: 'Runs', value: intlRuns.toLocaleString('en-IN') },
          { label: 'Wickets', value: intlWickets.toLocaleString('en-IN') },
        ],
      };
    }

    const fallbackRow = availableBattingRows[0] || availableBowlingRows[0];
    if (fallbackRow) {
      const bat = data?.batting?.[fallbackRow.key];
      const bowl = data?.bowling?.[fallbackRow.key];
      return {
        label: `${fallbackRow.label} Career`,
        items: [
          { label: 'Matches', value: String(bat?.matches || bowl?.matches || 0) },
          { label: 'Runs', value: Number(bat?.runs || 0).toLocaleString('en-IN') },
          { label: 'Wickets', value: Number(bowl?.wickets || 0).toLocaleString('en-IN') },
        ],
      };
    }

    return null;
  }, [data, availableBattingRows, availableBowlingRows]);

  // Career milestones — calculated strictly from non-overlapping formats (Issue 5).
  // International = Test + ODI + T20I only (never double-counting List A, T20, or IPL).
  const milestones = useMemo(() => {
    const intlBattingRows = availableBattingRows.filter((r) =>
      (INTL_KEYS as readonly string[]).includes(r.key)
    );
    const intlBowlingRows = availableBowlingRows.filter((r) =>
      (INTL_KEYS as readonly string[]).includes(r.key)
    );
    const isIntlScope = intlBattingRows.length > 0 || intlBowlingRows.length > 0;
    const batRowsToSum = isIntlScope ? intlBattingRows : availableBattingRows.slice(0, 1);
    const bowlRowsToSum = isIntlScope ? intlBowlingRows : availableBowlingRows.slice(0, 1);

    let bestScoreText = '';
    let bestScoreVal = 0;
    let total100s = 0;
    let total50s = 0;
    let totalCatches = 0;
    let totalStumpings = 0;
    let bestBowlingText = '';
    let bestWkts = 0;

    for (const row of batRowsToSum) {
      const s = row.stats;
      const hsVal = parseNumericScore(s.highest);
      if (hsVal > bestScoreVal) {
        bestScoreVal = hsVal;
        bestScoreText = `${s.highest} (${row.label})`;
      }
      total100s += Number(s.run100 || 0);
      total50s += Number(s.run50 || 0);
      totalCatches += Number(s.catches || 0);
      totalStumpings += Number(s.stumpings || 0);
    }

    for (const row of bowlRowsToSum) {
      const s = row.stats;
      const bbi = (s.bestinning || '').trim();
      if (bbi) {
        const w = Number(bbi.split('/')[0] || 0);
        if (w > bestWkts) {
          bestWkts = w;
          bestBowlingText = `${bbi} (${row.label})`;
        }
      }
    }

    return {
      scopeLabel: isIntlScope ? 'International' : batRowsToSum[0]?.label || bowlRowsToSum[0]?.label || 'Career',
      bestScoreText,
      total100s,
      total50s,
      totalCatches,
      totalStumpings,
      bestBowlingText,
    };
  }, [availableBattingRows, availableBowlingRows]);

  const battingStats: PlayerCareerStatsFormat | undefined = data?.batting?.[activeFormat];
  const bowlingStats: PlayerCareerStatsFormat | undefined = data?.bowling?.[activeFormat];
  const hasBatting = hasAnyBatting(battingStats);
  const hasBowling = hasAnyBowling(bowlingStats);

  const profileDetails = [
    { label: 'Full Name', value: player?.title || queryName },
    { label: 'Country', value: displayTeam },
    { label: 'Born', value: formatBirthdateWithAge(player?.birthdate) },
    { label: 'Birthplace', value: player?.birthplace },
    { label: 'Playing Role', value: roleLabel },
    { label: 'Batting Style', value: player?.batting_style },
    { label: 'Bowling Style', value: player?.bowling_style },
    { label: 'Fielding', value: player?.fielding_position },
  ].filter((item) => Boolean(item.value && String(item.value).trim()));

  const socialLinks = [
    { label: 'X / Twitter', href: player?.twitter_profile, color: 'text-sky-700 bg-sky-50 border-sky-200/80 hover:bg-sky-100' },
    { label: 'Instagram', href: player?.instagram_profile, color: 'text-rose-700 bg-rose-50 border-rose-200/80 hover:bg-rose-100' },
    { label: 'Facebook', href: player?.facebook_profile, color: 'text-blue-700 bg-blue-50 border-blue-200/80 hover:bg-blue-100' },
  ].filter((item): item is { label: string; href: string; color: string } => Boolean(item.href));

  return (
    <div className="min-h-screen bg-[#f4f6f9] py-5 sm:py-6 pb-14">
      <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 space-y-5">
        {/* 1. Clean Dark Broadcast Player Hero Card */}
        <div className="relative overflow-hidden rounded-md bg-gradient-to-br from-[#0a101d] via-[#111b2e] to-[#0b1220] border border-slate-800/90 text-white shadow-md">
          <div
            className="pointer-events-none absolute -top-24 -right-24 w-72 h-72 rounded-full bg-red-600/15 blur-3xl"
            aria-hidden="true"
          />
          <div className="relative z-10 p-5 sm:p-6 md:p-7 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            {/* Left Identity */}
            <div className="flex items-start sm:items-center gap-4 min-w-0">
              <div className="w-14 h-14 sm:w-[72px] sm:h-[72px] rounded-md bg-gradient-to-br from-red-600 to-rose-700 text-white flex items-center justify-center font-black text-2xl sm:text-3xl shadow-sm shrink-0 border border-white/10">
                {displayName && displayName !== 'Player Profile' ? (
                  displayName.charAt(0).toUpperCase()
                ) : (
                  <User className="w-7 h-7 text-white" />
                )}
              </div>

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-xl sm:text-2xl md:text-[28px] font-black tracking-tight text-white leading-tight">
                    {displayName}
                  </h1>
                  <TeamFlag teamName={displayTeam} size="sm" />
                </div>

                {/* Role & Playing Styles — Clean Single Flow */}
                <p className="text-xs sm:text-[13px] text-slate-300 font-medium leading-relaxed">
                  {[roleLabel, displayTeam, player?.batting_style, player?.bowling_style]
                    .filter(Boolean)
                    .map((text, idx) => (
                      <span key={`${text}-${idx}`}>
                        {idx > 0 && <span className="mx-1.5 text-slate-500">·</span>}
                        <span className={idx === 0 && roleLabel ? 'text-red-400 font-bold' : ''}>
                          {text}
                        </span>
                      </span>
                    ))}
                </p>

                {/* Subtle Meta Row (Birthplace, DOB, Injury, Socials) */}
                {(player?.birthplace ||
                  player?.birthdate ||
                  injuryObj ||
                  player?.twitter_profile ||
                  player?.instagram_profile) && (
                  <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 pt-1 text-[11.5px] text-slate-400 font-medium">
                    {player?.birthplace && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-500 shrink-0" />
                        <span>{player.birthplace}</span>
                      </span>
                    )}
                    {player?.birthdate && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-500 shrink-0" />
                        <span>{formatBirthdateWithAge(player.birthdate)}</span>
                      </span>
                    )}
                    {injuryObj &&
                      (injuryObj.status || injuryObj.reason || injuryObj.details) && (
                        <span className="inline-flex items-center gap-1 text-amber-300 font-bold">
                          <ShieldAlert className="w-3 h-3 text-amber-400 shrink-0" />
                          <span>{injuryObj.status || injuryObj.reason || 'Injury Update'}</span>
                        </span>
                      )}
                    {player?.twitter_profile && (
                      <SmartLink
                        href={player.twitter_profile}
                        className="inline-flex items-center gap-1 text-slate-200 hover:text-white font-semibold transition-colors"
                      >
                        X <ExternalLink className="w-2.5 h-2.5 text-slate-400" />
                      </SmartLink>
                    )}
                    {player?.instagram_profile && (
                      <SmartLink
                        href={player.instagram_profile}
                        className="inline-flex items-center gap-1 text-slate-200 hover:text-white font-semibold transition-colors"
                      >
                        Instagram <ExternalLink className="w-2.5 h-2.5 text-slate-400" />
                      </SmartLink>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right Quick Summary — Open Hairline Strip (No Nested Box) */}
            {!loading && heroSnapshot && (
              <div className="pt-4 lg:pt-0 lg:pl-7 border-t lg:border-t-0 lg:border-l border-white/10 shrink-0 lg:min-w-[290px]">
                <span className="text-[10px] font-bold uppercase tracking-[0.08em] text-slate-400 block mb-2">
                  {heroSnapshot.label} Summary
                </span>
                <div className="grid grid-cols-3 gap-5">
                  {heroSnapshot.items.map((item) => (
                    <div key={item.label}>
                      <span className="text-xl sm:text-2xl font-black text-white font-numeric leading-none block">
                        {item.value}
                      </span>
                      <span className="text-[10.5px] font-semibold text-slate-400 mt-1 block">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 2. Two-Column Analytics Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Main Left Column: Format Stats + All-Format Tables */}
          <div className="lg:col-span-8 min-w-0 space-y-5">
            {/* Career Statistics — Ultra-Clean Split Ledger */}
            <section className="bg-white border border-gray-200/90 rounded-md shadow-xs overflow-hidden">
              {/* Header + Clean Format Underline Tabs */}
              <div className="px-5 pt-4 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <h2 className="text-sm sm:text-[15px] font-extrabold text-gray-950 tracking-tight sm:pb-3.5">
                  Career Statistics
                </h2>
                <div className="flex items-center gap-5 overflow-x-auto scrollbar-hide -mb-px">
                  {FORMAT_TABS.filter((fmt) => loading || formatAvailability[fmt.key]).map((fmt) => {
                    const isActive = activeFormat === fmt.key;
                    return (
                      <button
                        key={fmt.key}
                        type="button"
                        onClick={() => setActiveFormat(fmt.key)}
                        className={`relative pb-3 text-xs sm:text-[13px] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                          isActive
                            ? 'font-extrabold text-red-600 after:content-[""] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-red-600'
                            : 'font-semibold text-gray-600 hover:text-gray-950'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {loading ? (
                <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-100 animate-pulse">
                  {[0, 1].map((col) => (
                    <div key={col} className="p-5 space-y-4">
                      <div className="h-3 w-24 bg-gray-200 rounded" />
                      <div className="h-8 w-32 bg-gray-200 rounded" />
                      <div className="space-y-3 pt-2">
                        {[...Array(6)].map((_, i) => (
                          <div key={i} className="flex justify-between">
                            <div className="h-3 w-24 bg-gray-100 rounded" />
                            <div className="h-3 w-12 bg-gray-200 rounded" />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : !hasBatting && !hasBowling ? (
                <div className="py-12 px-5 text-center">
                  <Award className="w-8 h-8 text-gray-300 mx-auto mb-2" />
                  <h3 className="font-bold text-gray-900 text-sm">
                    No {activeFormat.toUpperCase()} Records
                  </h3>
                  <p className="text-xs text-gray-500 mt-1">
                    Statistics for {activeFormat.toUpperCase()} are not available for this player.
                  </p>
                </div>
              ) : (
                <div
                  className={
                    hasBatting && hasBowling
                      ? 'grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-gray-200/80'
                      : 'block'
                  }
                >
                  {/* BATTING COLUMN */}
                  {hasBatting && (
                    <div className="p-5">
                      <div className="flex items-center gap-2 mb-3">
                        <span className="w-2 h-2 rounded-full bg-red-600 shrink-0" />
                        <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-gray-500">
                          Batting · {activeFormat.toUpperCase()}
                        </h3>
                      </div>

                      <div className="flex items-baseline gap-2 pb-4 mb-1 border-b border-gray-100">
                        <span className="text-3xl font-black text-gray-950 font-numeric tracking-tight leading-none">
                          {Number(battingStats?.runs || 0).toLocaleString('en-IN')}
                        </span>
                        <span className="text-xs font-semibold text-gray-400">runs</span>
                      </div>

                      <dl
                        className={
                          !hasBowling
                            ? 'grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8 text-xs sm:text-[13px]'
                            : 'text-xs sm:text-[13px]'
                        }
                      >
                        {[
                          {
                            label: 'Matches / Innings',
                            value: `${battingStats?.matches ?? '—'} / ${battingStats?.innings ?? '—'}`,
                          },
                          { label: 'Not Outs', value: battingStats?.notout ?? 0 },
                          { label: 'Highest Score', value: battingStats?.highest ?? '—' },
                          { label: 'Average', value: battingStats?.average ?? '—' },
                          { label: 'Strike Rate', value: battingStats?.strike ?? '—' },
                          {
                            label: '100s / 50s',
                            value: `${battingStats?.run100 ?? 0} / ${battingStats?.run50 ?? 0}`,
                          },
                          {
                            label: '4s / 6s',
                            value: `${battingStats?.run4 ?? 0} / ${battingStats?.run6 ?? 0}`,
                          },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className="py-2.5 flex items-center justify-between gap-4 border-b border-gray-100 last:border-b-0"
                          >
                            <dt className="text-gray-500 font-medium">{row.label}</dt>
                            <dd className="text-gray-950 font-bold font-numeric">{row.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}

                  {/* BOWLING COLUMN */}
                  {hasBowling && (
                    <div className="p-5">
                      <div className="flex items-center gap-2 mb-3">
                        <span className="w-2 h-2 rounded-full bg-[#0f7b3f] shrink-0" />
                        <h3 className="text-[11px] font-extrabold uppercase tracking-[0.08em] text-gray-500">
                          Bowling · {activeFormat.toUpperCase()}
                        </h3>
                      </div>

                      <div className="flex items-baseline gap-2 pb-4 mb-1 border-b border-gray-100">
                        <span className="text-3xl font-black text-gray-950 font-numeric tracking-tight leading-none">
                          {Number(bowlingStats?.wickets || 0).toLocaleString('en-IN')}
                        </span>
                        <span className="text-xs font-semibold text-gray-400">wickets</span>
                      </div>

                      <dl
                        className={
                          !hasBatting
                            ? 'grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8 text-xs sm:text-[13px]'
                            : 'text-xs sm:text-[13px]'
                        }
                      >
                        {[
                          {
                            label: 'Matches / Innings',
                            value: `${bowlingStats?.matches ?? '—'} / ${bowlingStats?.innings ?? '—'}`,
                          },
                          { label: 'Overs', value: bowlingStats?.overs ?? '—' },
                          { label: 'Best Bowling', value: bowlingStats?.bestinning || '—' },
                          { label: 'Average', value: bowlingStats?.average ?? '—' },
                          { label: 'Economy', value: bowlingStats?.econ ?? '—' },
                          { label: 'Strike Rate', value: bowlingStats?.strike ?? '—' },
                          {
                            label: '4w / 5w',
                            value: `${bowlingStats?.wicket4i ?? 0} / ${bowlingStats?.wicket5i ?? 0}`,
                          },
                        ].map((row) => (
                          <div
                            key={row.label}
                            className="py-2.5 flex items-center justify-between gap-4 border-b border-gray-100 last:border-b-0"
                          >
                            <dt className="text-gray-500 font-medium">{row.label}</dt>
                            <dd className="text-gray-950 font-bold font-numeric">{row.value}</dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* All-Format Batting Summary Table */}
            {!loading && availableBattingRows.length > 0 && (
              <section className="bg-white border border-gray-200/90 rounded-md shadow-xs overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <TrendingUp className="w-4 h-4 text-red-600" />
                    <h2 className="text-sm font-extrabold text-gray-950 tracking-tight">
                      Batting Career
                    </h2>
                  </div>
                  <span className="sm:hidden text-[10px] font-semibold text-gray-400">
                    Swipe →
                  </span>
                </div>
                <div className="overflow-x-auto touch-pan-x">
                  <table className="w-full text-left border-collapse min-w-[660px]">
                    <thead>
                      <tr className="bg-gray-50/90 border-b border-gray-200 text-[10.5px] font-extrabold uppercase tracking-wider text-gray-500">
                        <th className="py-2.5 px-4 sticky left-0 bg-gray-50/95 z-10 shadow-[1px_0_0_0_rgba(229,231,235,0.8)]">Format</th>
                        <th className="py-2.5 px-2.5 text-right">Mat</th>
                        <th className="py-2.5 px-2.5 text-right">Inn</th>
                        <th className="py-2.5 px-2.5 text-right">NO</th>
                        <th className="py-2.5 px-2.5 text-right">Runs</th>
                        <th className="py-2.5 px-2.5 text-right">HS</th>
                        <th className="py-2.5 px-2.5 text-right">Avg</th>
                        <th className="py-2.5 px-2.5 text-right">SR</th>
                        <th className="py-2.5 px-2.5 text-right">100</th>
                        <th className="py-2.5 px-2.5 text-right">50</th>
                        <th className="py-2.5 px-2.5 text-right">4s</th>
                        <th className="py-2.5 px-4 text-right">6s</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-xs sm:text-[13px]">
                      {availableBattingRows.map((row) => {
                        const isSelected = activeFormat === row.key;
                        return (
                          <tr
                            key={row.key}
                            onClick={() => setActiveFormat(row.key)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-red-50/60'
                                : 'hover:bg-slate-50/90'
                            }`}
                          >
                            <td
                              className={`py-3 px-4 font-extrabold whitespace-nowrap border-l-2 sticky left-0 z-10 shadow-[1px_0_0_0_rgba(229,231,235,0.8)] ${
                                isSelected
                                  ? 'border-l-red-600 text-red-700 bg-red-50'
                                  : 'border-l-transparent text-gray-900 bg-white'
                              }`}
                            >
                              {row.label}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.matches ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.innings ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-500">
                              {row.stats.notout ?? 0}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric font-black text-gray-950">
                              {row.stats.runs ?? 0}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric font-bold text-gray-900">
                              {row.stats.highest ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric font-semibold text-gray-800">
                              {row.stats.average ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.strike ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric font-bold text-gray-800">
                              {row.stats.run100 ?? 0}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.run50 ?? 0}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-600">
                              {row.stats.run4 ?? 0}
                            </td>
                            <td className="py-3 px-4 text-right font-numeric text-gray-600">
                              {row.stats.run6 ?? 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}

            {/* All-Format Bowling Summary Table */}
            {!loading && availableBowlingRows.length > 0 && (
              <section className="bg-white border border-gray-200/90 rounded-md shadow-xs overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Target className="w-4 h-4 text-[#0f7b3f]" />
                    <h2 className="text-sm font-extrabold text-gray-950 tracking-tight">
                      Bowling Career
                    </h2>
                  </div>
                  <span className="sm:hidden text-[10px] font-semibold text-gray-400">
                    Swipe →
                  </span>
                </div>
                <div className="overflow-x-auto touch-pan-x">
                  <table className="w-full text-left border-collapse min-w-[620px]">
                    <thead>
                      <tr className="bg-gray-50/90 border-b border-gray-200 text-[10.5px] font-extrabold uppercase tracking-wider text-gray-500">
                        <th className="py-2.5 px-4 sticky left-0 bg-gray-50/95 z-10 shadow-[1px_0_0_0_rgba(229,231,235,0.8)]">Format</th>
                        <th className="py-2.5 px-2.5 text-right">Mat</th>
                        <th className="py-2.5 px-2.5 text-right">Inn</th>
                        <th className="py-2.5 px-2.5 text-right">Overs</th>
                        <th className="py-2.5 px-2.5 text-right">Wkts</th>
                        <th className="py-2.5 px-2.5 text-right">BBI</th>
                        <th className="py-2.5 px-2.5 text-right">Avg</th>
                        <th className="py-2.5 px-2.5 text-right">Econ</th>
                        <th className="py-2.5 px-2.5 text-right">SR</th>
                        <th className="py-2.5 px-2.5 text-right">4w</th>
                        <th className="py-2.5 px-4 text-right">5w</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 text-xs sm:text-[13px]">
                      {availableBowlingRows.map((row) => {
                        const isSelected = activeFormat === row.key;
                        return (
                          <tr
                            key={row.key}
                            onClick={() => setActiveFormat(row.key)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-emerald-50/60'
                                : 'hover:bg-slate-50/90'
                            }`}
                          >
                            <td
                              className={`py-3 px-4 font-extrabold whitespace-nowrap border-l-2 sticky left-0 z-10 shadow-[1px_0_0_0_rgba(229,231,235,0.8)] ${
                                isSelected
                                  ? 'border-l-[#0f7b3f] text-[#0f7b3f] bg-emerald-50'
                                  : 'border-l-transparent text-gray-900 bg-white'
                              }`}
                            >
                              {row.label}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.matches ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.innings ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-600">
                              {row.stats.overs ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric font-black text-gray-950">
                              {row.stats.wickets ?? 0}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric font-bold text-gray-900">
                              {row.stats.bestinning || '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric font-semibold text-gray-800">
                              {row.stats.average ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.econ ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-700">
                              {row.stats.strike ?? '—'}
                            </td>
                            <td className="py-3 px-2.5 text-right font-numeric text-gray-600">
                              {row.stats.wicket4i ?? 0}
                            </td>
                            <td className="py-3 px-4 text-right font-numeric font-bold text-gray-800">
                              {row.stats.wicket5i ?? 0}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </div>

          {/* Right Sidebar: Personal Info, Milestones & Socials */}
          <aside className="lg:col-span-4 space-y-5">
            {/* Personal Information Card */}
            {profileDetails.length > 0 && (
              <div className="bg-white border border-gray-200/90 rounded-md shadow-xs overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-gray-100 flex items-center gap-2">
                  <User className="w-4 h-4 text-red-600" />
                  <h2 className="text-sm font-extrabold text-gray-950 tracking-tight">
                    Personal Information
                  </h2>
                </div>
                <dl className="divide-y divide-gray-100 text-xs sm:text-[13px]">
                  {profileDetails.map((item) => (
                    <div
                      key={item.label}
                      className="px-4 sm:px-5 py-3 flex items-start justify-between gap-4"
                    >
                      <dt className="text-gray-500 font-semibold shrink-0">
                        {item.label}
                      </dt>
                      <dd className="text-gray-900 font-bold text-right flex items-center justify-end gap-1.5 min-w-0">
                        {item.label === 'Country' && (
                          <TeamFlag teamName={displayTeam} size="xs" />
                        )}
                        {item.label === 'Birthplace' && (
                          <MapPin className="w-3 h-3 text-gray-400 shrink-0" />
                        )}
                        <span className="break-words">{item.value}</span>
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}

            {/* Injury / Fitness Status */}
            {injuryObj &&
              (injuryObj.status || injuryObj.reason || injuryObj.details) && (
                <div className="bg-amber-50 border border-amber-200/90 rounded-md p-4 sm:p-5 space-y-1.5">
                  <div className="flex items-center gap-2 text-amber-800">
                    <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                    <h2 className="text-sm font-extrabold">Fitness Update</h2>
                  </div>
                  <p className="text-xs font-bold text-amber-900">
                    {injuryObj.status || injuryObj.reason}
                  </p>
                  {injuryObj.details && (
                    <p className="text-xs text-amber-800/90 leading-relaxed">
                      {injuryObj.details}
                    </p>
                  )}
                  {injuryObj.return_date && (
                    <p className="text-[11px] font-semibold text-amber-700 pt-0.5">
                      Expected return: {injuryObj.return_date}
                    </p>
                  )}
                </div>
              )}

            {/* Career Highlights Card — Clean Hairline Rows */}
            {!loading &&
              (milestones.bestScoreText ||
                milestones.bestBowlingText ||
                milestones.total100s > 0 ||
                milestones.total50s > 0 ||
                milestones.totalCatches > 0) && (
                <div className="bg-white border border-gray-200/90 rounded-md shadow-xs overflow-hidden">
                  <div className="px-4 sm:px-5 py-3.5 border-b border-gray-100 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Award className="w-4 h-4 text-red-600" />
                      <h2 className="text-sm font-extrabold text-gray-950 tracking-tight">
                        Career Highlights
                      </h2>
                    </div>
                    <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-gray-100 text-gray-600">
                      {milestones.scopeLabel}
                    </span>
                  </div>
                  <dl className="divide-y divide-gray-100 text-xs sm:text-[13px]">
                    {milestones.bestScoreText && (
                      <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4">
                        <dt className="text-gray-500 font-semibold">Best Score</dt>
                        <dd className="text-gray-950 font-black font-numeric">
                          {milestones.bestScoreText}
                        </dd>
                      </div>
                    )}
                    {milestones.bestBowlingText && (
                      <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4">
                        <dt className="text-gray-500 font-semibold">Best Bowling</dt>
                        <dd className="text-[#0f7b3f] font-black font-numeric">
                          {milestones.bestBowlingText}
                        </dd>
                      </div>
                    )}
                    {(milestones.total100s > 0 || milestones.total50s > 0) && (
                      <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4">
                        <dt className="text-gray-500 font-semibold">100s / 50s</dt>
                        <dd className="text-gray-950 font-bold font-numeric">
                          {milestones.total100s} / {milestones.total50s}
                        </dd>
                      </div>
                    )}
                    {(milestones.totalCatches > 0 || milestones.totalStumpings > 0) && (
                      <div className="px-4 sm:px-5 py-3 flex items-center justify-between gap-4">
                        <dt className="text-gray-500 font-semibold">
                          {milestones.totalStumpings > 0 ? 'Ct / St' : 'Catches'}
                        </dt>
                        <dd className="text-gray-950 font-bold font-numeric">
                          {milestones.totalStumpings > 0
                            ? `${milestones.totalCatches} / ${milestones.totalStumpings}`
                            : milestones.totalCatches}
                        </dd>
                      </div>
                    )}
                  </dl>
                </div>
              )}

            {/* Official Social Links */}
            {socialLinks.length > 0 && (
              <div className="bg-white border border-gray-200/90 rounded-md shadow-xs overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-gray-100">
                  <h2 className="text-sm font-extrabold text-gray-950 tracking-tight">
                    Official Profiles
                  </h2>
                </div>
                <div className="p-4 flex flex-wrap gap-2">
                  {socialLinks.map((social) => (
                    <SmartLink
                      key={social.label}
                      href={social.href}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-bold transition ${social.color}`}
                    >
                      <span>{social.label}</span>
                      <ExternalLink className="w-3 h-3" />
                    </SmartLink>
                  ))}
                </div>
              </div>
            )}
          </aside>
        </div>
      </div>
    </div>
  );
}
