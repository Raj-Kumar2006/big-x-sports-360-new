import { useEffect, useState } from 'react';
import { TrendingUp, Coins, CheckCircle2, AlertCircle } from '../common/icons';
import { getMatchOdds, getMatchSettledOdds } from '../../services/cricketApi';
import type { MatchOddsResponse, SettledOddsResponse } from '../../types';

interface MatchOddsPanelProps {
  matchId: string | number;
  teamAName: string;
  teamBName: string;
  liveOddsOverride?: MatchOddsResponse | null;
}

function calcImpliedProb(decimalStr?: string): number {
  const n = Number(decimalStr);
  if (!n || n <= 1) return 0;
  return 100 / n;
}

interface MatchOddsCompactCardProps {
  odds?: MatchOddsResponse | null;
  teamALabel: string;
  teamBLabel: string;
  isUpcoming?: boolean;
}

/**
 * Compact odds and implied win-probability card shared between live inline view and pre-match Info tab.
 */
export function MatchOddsCompactCard({
  odds,
  teamALabel,
  teamBLabel,
  isUpcoming = false,
}: MatchOddsCompactCardProps) {
  const liveOddsObj =
    odds?.live_odds && !Array.isArray(odds.live_odds) ? odds.live_odds : null;
  const mOdds = liveOddsObj?.matchodds;
  const backA = Number(mOdds?.teama?.back || 0);
  const backB = Number(mOdds?.teamb?.back || 0);
  const backDraw = Number(mOdds?.draw?.back || 0);

  if (!mOdds || (!backA && !backB)) return null;

  const rawA = calcImpliedProb(mOdds.teama?.back);
  const rawB = calcImpliedProb(mOdds.teamb?.back);
  const rawD = calcImpliedProb(mOdds.draw?.back);
  const sum = rawA + rawB + rawD;
  const pctA = sum > 0 ? Math.round((rawA / sum) * 100) : 0;
  const pctD = sum > 0 ? Math.round((rawD / sum) * 100) : 0;
  const pctB = sum > 0 ? Math.max(0, 100 - pctA - pctD) : 0;

  const oddsItems = [
    {
      key: 'teama',
      label: teamALabel,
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
      label: teamBLabel,
      back: mOdds.teamb?.back,
      lay: mOdds.teamb?.lay,
    },
  ];

  return (
    <div className="bg-white border border-gray-200 rounded-md p-3.5 sm:p-4 shadow-xs space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 flex-wrap">
          <TrendingUp className="w-4 h-4 text-red-600 shrink-0" />
          <span className="text-xs sm:text-sm font-extrabold text-gray-900 tracking-tight">
            {isUpcoming ? 'Pre-Match Odds & Win Probability' : 'Win Probability & Match Odds'}
          </span>
          <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] font-semibold text-gray-400">
            <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
            Back
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500 ml-0.5" />
            Lay
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {oddsItems.map((item) => (
            <div
              key={item.key}
              className="inline-flex items-center gap-1.5 bg-gray-50 border border-gray-200 rounded-md px-2 py-1 text-[11px] font-numeric"
            >
              <span className="font-bold text-gray-900 pr-0.5">{item.label}</span>
              <span
                title="Back odds"
                className="px-1.5 py-0.5 rounded-[4px] bg-sky-50 text-sky-700 border border-sky-200/80 font-bold min-w-[30px] text-center"
              >
                {item.back || '—'}
              </span>
              <span
                title="Lay odds"
                className="px-1.5 py-0.5 rounded-[4px] bg-rose-50 text-rose-700 border border-rose-200/80 font-bold min-w-[30px] text-center"
              >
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
              <span className="font-semibold">{teamALabel}</span>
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
              <span className="font-semibold">{teamBLabel}</span>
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
}

export default function MatchOddsPanel({
  matchId,
  teamAName,
  teamBName,
  liveOddsOverride,
}: MatchOddsPanelProps) {
  const [oddsData, setOddsData] = useState<MatchOddsResponse | null>(liveOddsOverride || null);
  const [settledData, setSettledData] = useState<SettledOddsResponse | null>(null);
  const [loading, setLoading] = useState(!liveOddsOverride);

  useEffect(() => {
    if (liveOddsOverride) {
      setOddsData(liveOddsOverride);
    }
  }, [liveOddsOverride]);

  useEffect(() => {
    let active = true;
    setLoading(true);

    Promise.all([
      getMatchOdds(matchId).catch(() => null),
      getMatchSettledOdds(matchId).catch(() => null),
    ])
      .then(([oddsRes, settledRes]) => {
        if (!active) return;
        if (oddsRes) setOddsData(oddsRes);
        if (settledRes) setSettledData(settledRes);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [matchId]);

  if (loading) {
    return (
      <div className="bg-white border border-gray-200 rounded-md p-6 space-y-4 animate-pulse">
        <div className="h-5 w-44 bg-gray-200 rounded" />
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="h-20 bg-gray-100 rounded-md" />
          <div className="h-20 bg-gray-100 rounded-md" />
          <div className="h-20 bg-gray-100 rounded-md" />
        </div>
      </div>
    );
  }

  const liveOddsObj =
    oddsData?.live_odds && !Array.isArray(oddsData.live_odds) ? oddsData.live_odds : null;
  const matchOdds = liveOddsObj?.matchodds;
  const bookmaker = liveOddsObj?.bookmaker;
  const sessionOdds = oddsData?.session_odds || [];

  const probA = calcImpliedProb(matchOdds?.teama?.back);
  const probB = calcImpliedProb(matchOdds?.teamb?.back);
  const probDraw = calcImpliedProb(matchOdds?.draw?.back);
  const probTotal = probA + probB + probDraw;
  const normA = probTotal > 0 ? Math.round((probA / probTotal) * 100) : 0;
  const normDraw = probTotal > 0 ? Math.round((probDraw / probTotal) * 100) : 0;
  const normB = probTotal > 0 ? Math.max(0, 100 - normA - normDraw) : 0;

  return (
    <div className="space-y-4">
      {/* Live Match Odds & Implied Win Probability */}
      <div className="bg-white border border-gray-200 rounded-md p-4 sm:p-6 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-md bg-red-50 border border-red-100 flex items-center justify-center">
              <TrendingUp className="w-4 h-4 text-red-600" />
            </div>
            <div>
              <h3 className="text-base sm:text-lg font-black text-gray-950 tracking-tight">
                Live Win Probability &amp; Market Odds
              </h3>
              <p className="text-xs text-gray-500 font-medium">
                Real-time exchange odds, bookmaker rates &amp; session lines
              </p>
            </div>
          </div>
          <span className="text-[10.5px] font-bold text-gray-500 uppercase tracking-wider bg-gray-100 px-2.5 py-1 rounded-full">
            Exchange Feed
          </span>
        </div>

        {matchOdds ? (
          <div className="space-y-4">
            {/* Probability Bar */}
            {probTotal > 0 && (
              <div className="bg-gray-50 border border-gray-200/80 rounded-md p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs font-extrabold">
                  <span className="text-blue-700">{teamAName} {normA}%</span>
                  {normDraw > 0 && <span className="text-gray-500">Draw {normDraw}%</span>}
                  <span className="text-red-700">{teamBName} {normB}%</span>
                </div>
                <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-gray-200">
                  <div style={{ width: `${normA}%` }} className="bg-blue-600 transition-all duration-300" />
                  {normDraw > 0 && (
                    <div style={{ width: `${normDraw}%` }} className="bg-gray-400 transition-all duration-300" />
                  )}
                  <div style={{ width: `${normB}%` }} className="bg-red-600 transition-all duration-300" />
                </div>
              </div>
            )}

            {/* Match Odds Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[
                { label: teamAName, data: matchOdds.teama, accent: 'border-blue-200 bg-blue-50/40' },
                ...(matchOdds.draw
                  ? [{ label: 'Draw / Tie', data: matchOdds.draw, accent: 'border-gray-200 bg-gray-50/70' }]
                  : []),
                { label: teamBName, data: matchOdds.teamb, accent: 'border-red-200 bg-red-50/40' },
              ].map((side) => (
                <div key={side.label} className={`border rounded-md p-3.5 ${side.accent}`}>
                  <span className="text-xs font-black text-gray-900 block mb-2">{side.label}</span>
                  <div className="grid grid-cols-2 gap-2 text-center font-numeric">
                    <div className="bg-sky-100/80 border border-sky-200 rounded-lg py-1.5 px-2">
                      <span className="text-[10px] font-bold uppercase text-sky-700 block">Back</span>
                      <span className="text-sm font-black text-sky-950">{side.data?.back || '—'}</span>
                    </div>
                    <div className="bg-rose-100/80 border border-rose-200 rounded-lg py-1.5 px-2">
                      <span className="text-[10px] font-bold uppercase text-rose-700 block">Lay</span>
                      <span className="text-sm font-black text-rose-950">{side.data?.lay || '—'}</span>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {bookmaker && (Number(bookmaker.teama?.back || 0) > 0 || Number(bookmaker.teamb?.back || 0) > 0) && (
              <div className="pt-2 border-t border-gray-100 flex flex-wrap items-center gap-3 text-xs">
                <span className="font-bold text-gray-600 uppercase text-[11px] flex items-center gap-1">
                  <Coins className="w-3.5 h-3.5 text-amber-500" />
                  Bookmaker:
                </span>
                {Number(bookmaker.teama?.back || 0) > 0 && (
                  <span className="px-2.5 py-1 rounded-md bg-gray-100 font-bold text-gray-800 font-numeric">
                    {teamAName}: {bookmaker.teama?.back} / {bookmaker.teama?.lay || '—'}
                  </span>
                )}
                {Number(bookmaker.teamb?.back || 0) > 0 && (
                  <span className="px-2.5 py-1 rounded-md bg-gray-100 font-bold text-gray-800 font-numeric">
                    {teamBName}: {bookmaker.teamb?.back} / {bookmaker.teamb?.lay || '—'}
                  </span>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="py-8 text-center text-xs text-gray-500 bg-gray-50 rounded-md border border-dashed border-gray-200">
            Live exchange odds are currently closed or only active during live play.
          </div>
        )}
      </div>

      {/* Session Markets */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 bg-white border border-gray-200 rounded-md p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center justify-between border-b border-gray-100 pb-3">
            <h4 className="font-extrabold text-sm sm:text-base text-gray-900">Session / Over Markets</h4>
            <span className="text-[11px] font-bold text-gray-500">{sessionOdds.length} active</span>
          </div>

          {sessionOdds.length > 0 ? (
            <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
              {sessionOdds.slice(0, 20).map((s, idx) => (
                <div key={s.question_id || idx} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-gray-900 truncate">{s.title}</p>
                    <span className="text-[10.5px] font-semibold text-gray-500">{s.status || 'Open'}</span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 font-numeric">
                    <span className="px-2.5 py-1 rounded bg-rose-50 border border-rose-200 text-rose-800 font-extrabold">
                      No: {s.lay_condition || s.lay || '—'}
                    </span>
                    <span className="px-2.5 py-1 rounded bg-sky-50 border border-sky-200 text-sky-800 font-extrabold">
                      Yes: {s.back_condition || s.back || '—'}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-gray-500 py-8 text-center">No active session markets for this fixture.</p>
          )}
        </div>

        {/* Settled Odds */}
        <div className="lg:col-span-5 bg-white border border-gray-200 rounded-md p-4 sm:p-5 shadow-xs space-y-3">
          <div className="flex items-center gap-2 border-b border-gray-100 pb-3">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            <h4 className="font-extrabold text-sm sm:text-base text-gray-900">Settled Markets</h4>
          </div>

          {settledData?.available && settledData.items.length > 0 ? (
            <div className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
              {settledData.items.slice(0, 15).map((item, idx) => (
                <div key={item.question_id || idx} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-gray-800 truncate">{item.title}</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-bold shrink-0">
                    {item.result || item.status || 'Settled'}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 px-4 text-center bg-gray-50 rounded-md border border-dashed border-gray-200 space-y-1.5">
              <AlertCircle className="w-5 h-5 text-gray-400 mx-auto" />
              <p className="text-xs font-semibold text-gray-700">
                {settledData?.reason || 'No settled markets recorded yet.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
