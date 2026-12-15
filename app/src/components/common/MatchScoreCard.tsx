import { Link } from 'react-router-dom';
import { memo } from 'react';
import TeamFlag from './TeamFlag';
import { formatCompactScoreParts } from '../../services/cricketApi';

function resolveRelativeIstLabel(
  targetYear: number,
  targetMonth: number,
  targetDay: number,
  fallback: string
): string {
  try {
    const nowIstStr = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const [ny, nm, nd] = nowIstStr.split('-').map(Number);
    const todayUtc = Date.UTC(ny, nm - 1, nd);
    const targetUtc = Date.UTC(targetYear, targetMonth - 1, targetDay);
    const diffDays = Math.round((targetUtc - todayUtc) / 86_400_000);
    if (diffDays === 0) return 'Today';
    if (diffDays === 1) return 'Tomorrow';
  } catch {
    // Fallback below
  }
  return fallback;
}

export function formatIndianDateTime(
  dateStrIst?: string,
  dateStrUtc?: string,
  timestamp?: number
): {
  date: string;
  relativeDate: string;
  time: string;
  fullIst: string;
} {
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  if (dateStrIst && typeof dateStrIst === 'string' && dateStrIst.includes(' ')) {
    try {
      const [dPart, tPart] = dateStrIst.trim().split(/\s+/);
      const [year, month, day] = dPart.split('-').map(Number);
      const [hours, minutes] = tPart.split(':').map(Number);

      if (year && month && day !== undefined && hours !== undefined && minutes !== undefined) {
        const d = new Date(year, month - 1, day);
        const dayName = dayNames[d.getDay()] || '';
        const monthName = monthNames[month - 1] || '';

        const ampm = hours >= 12 ? 'PM' : 'AM';
        const h12 = hours % 12 || 12;
        const formattedMins = minutes < 10 ? `0${minutes}` : `${minutes}`;

        const date = `${dayName}, ${day} ${monthName}`;
        const relativeDate = resolveRelativeIstLabel(year, month, day, date);
        const time = `${h12}:${formattedMins} ${ampm}`;

        return {
          date,
          relativeDate,
          time,
          fullIst: `${date} • ${time} IST`,
        };
      }
    } catch {
      // Fallback below
    }
  }

  try {
    let d: Date | null = null;
    if (timestamp) {
      const ms = timestamp > 10000000000 ? timestamp : timestamp * 1000;
      d = new Date(ms);
    } else if (dateStrUtc) {
      const isoStr = dateStrUtc.includes('T')
        ? dateStrUtc
        : dateStrUtc.replace(' ', 'T') + (dateStrUtc.endsWith('Z') ? '' : 'Z');
      d = new Date(isoStr);
    }

    if (d && !isNaN(d.getTime())) {
      const istString = d.toLocaleString('en-US', {
        timeZone: 'Asia/Kolkata',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
      });

      const timeMatch = istString.match(/(\d{1,2}:\d{2}\s*(?:AM|PM))/i);
      const time = timeMatch ? timeMatch[1].toUpperCase() : '3:30 PM';

      const istDate = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }));
      const dayName = dayNames[istDate.getDay()];
      const day = istDate.getDate();
      const monthName = monthNames[istDate.getMonth()];
      const date = `${dayName}, ${day} ${monthName}`;
      const relativeDate = resolveRelativeIstLabel(
        istDate.getFullYear(),
        istDate.getMonth() + 1,
        day,
        date
      );

      return {
        date,
        relativeDate,
        time,
        fullIst: `${date} • ${time} IST`,
      };
    }
  } catch {
    // Fallback below
  }

  return {
    date: '',
    relativeDate: '',
    time: '',
    fullIst: '',
  };
}

export function buildCompactHeaderParts(m: any): { lead: string; sub: string } {
  if (m.header_lead) {
    return { lead: m.header_lead, sub: m.header_sub || '' };
  }
  const format = (m.format_str || '').trim();
  const rawSub = (m.subtitle || '').trim();
  let lead = rawSub;
  if (lead && format && /\bmatch\b/i.test(lead)) {
    lead = lead.replace(/\bmatch\b/i, format);
  } else if (!lead) {
    lead = format || 'Match';
  }

  const abbr = (typeof m.competition === 'object' ? m.competition?.abbr : '')?.trim() || '';
  const compTitle =
    (typeof m.competition === 'object' ? m.competition?.title : m.competition)?.trim() || '';
  const vsFallback =
    m.teama?.short_name && m.teamb?.short_name
      ? `${m.teama.short_name} vs ${m.teamb.short_name}`
      : '';
  const sub = abbr || m.short_title || vsFallback || compTitle;

  return { lead, sub };
}

const IMPORTANT_STATUS_REGEX =
  /(\b(?:an innings and \d+\s+runs?|\d+\s+(?:runs?|wickets?|wkts?|balls?|overs?)|target\s+\d+|super over)\b\.?)/gi;

/**
 * Emphasizes key match margins, targets, and remaining runs/balls inside status notes
 * while keeping surrounding labels readable.
 */
export function HighlightedStatusText({
  text,
  highlightClassName = 'font-bold text-gray-950',
}: {
  text: string;
  highlightClassName?: string;
}) {
  if (!text) return null;
  const parts = text.split(IMPORTANT_STATUS_REGEX);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <strong key={idx} className={highlightClassName}>
            {part}
          </strong>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </>
  );
}

interface MatchScoreCardProps {
  match: any;
  onClick?: () => void;
  className?: string;
}

function MatchScoreCard({
  match,
  onClick,
  className = '',
}: MatchScoreCardProps) {
  const statusNum = Number(match.status);
  const isLiveMatch = Boolean(match.is_live) || statusNum === 3;
  const isUpcoming = !isLiveMatch && (Boolean(match.is_upcoming) || statusNum === 1);
  const isCompleted = statusNum === 2;

  const { lead, sub } = buildCompactHeaderParts(match);

  const rawTeamA = match.teama?.scores_full || match.teama?.scores || '';
  const rawTeamB = match.teamb?.scores_full || match.teamb?.scores || '';
  const teamAScore = formatCompactScoreParts(rawTeamA);
  const teamBScore = formatCompactScoreParts(rawTeamB);
  const teamAYetToBat = isLiveMatch && !teamAScore.score && Boolean(teamBScore.score);
  const teamBYetToBat = isLiveMatch && !teamBScore.score && Boolean(teamAScore.score);

  // Support both pre-mapped LiveScores objects and raw EntitySport match items
  const fallbackTiming =
    isUpcoming && (!match.upcoming_date || !match.upcoming_time)
      ? formatIndianDateTime(match.date_start_ist, match.date_start, match.timestamp_start)
      : null;

  const upcomingDate = match.upcoming_date || fallbackTiming?.relativeDate || fallbackTiming?.date || '';
  const upcomingTime = match.upcoming_time || fallbackTiming?.time || '';
  const upcomingFull = match.upcoming_full || fallbackTiming?.fullIst || '';
  const venueName = match.venue_name || match.venue?.name || '';

  const bottomNote = isUpcoming
    ? venueName
      ? `Venue: ${venueName}`
      : upcomingFull
        ? `Starts ${upcomingFull}`
        : ''
    : [match.result_text, match.status_subtext].filter(Boolean).join(' • ') ||
      match.status_note ||
      match.equation ||
      '';

  return (
    <Link
      to={`/match/${match.match_id}`}
      onClick={onClick}
      className={`group/card bg-white rounded-md border border-gray-200/90 shadow-xs hover:shadow-md hover:border-gray-300 transition-[box-shadow,border-color] duration-200 p-3.5 min-h-[148px] flex flex-col justify-between gap-2.5 overflow-hidden font-match-card ${className}`}
    >
      {/* Top Row: Compact Format + Series/Teams Context | Solid Status Pill */}
      <div className="flex items-center justify-between gap-2 min-h-[20px]">
        <p className="text-[11px] leading-tight truncate min-w-0">
          <span className="font-bold text-gray-900">{lead}</span>
          {sub && <span className="font-medium text-gray-500"> · {sub}</span>}
        </p>

        {isLiveMatch ? (
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase tracking-wider text-white bg-[#0f7b3f] shrink-0">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            LIVE
          </span>
        ) : isUpcoming ? (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold text-[#1e40af] bg-[#eef2f8] shrink-0">
            Upcoming
          </span>
        ) : isCompleted ? (
          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold text-gray-700 bg-gray-100 shrink-0">
            Result
          </span>
        ) : null}
      </div>

      {/* Middle Rows: Team Flags, Short Codes & Broadcast Score Formatting */}
      <div className="space-y-1.5">
        {/* Team A Row */}
        <div className="flex items-center justify-between gap-2 min-h-[24px]">
          <div className="flex items-center gap-2 min-w-0">
            <TeamFlag
              teamName={match.teama?.name}
              shortName={match.teama?.short_name}
              logoUrl={match.teama?.logo_url}
              size="xs"
            />
            <span className="font-bold text-[13px] text-gray-900 tracking-tight truncate">
              {match.teama?.short_name || match.teama?.name}
            </span>
          </div>

          <div className="shrink-0 text-right font-numeric leading-none">
            {isUpcoming ? (
              <span className="text-[11px] font-medium text-gray-500">{upcomingDate}</span>
            ) : teamAScore.score ? (
              <span className="inline-flex items-baseline gap-1">
                {teamAScore.previous && (
                  <span className="text-[11.5px] font-medium text-gray-500">
                    {teamAScore.previous}
                  </span>
                )}
                <span className="font-live-score font-extrabold text-gray-950 text-[15px] tracking-tight">
                  {teamAScore.score}
                </span>
                {teamAScore.overs && (
                  <span className="text-[10.5px] font-medium text-gray-500">
                    {teamAScore.overs}
                  </span>
                )}
              </span>
            ) : teamAYetToBat ? (
              <span className="text-[11.5px] font-medium text-gray-500">Yet to bat</span>
            ) : null}
          </div>
        </div>

        {/* Team B Row */}
        <div className="flex items-center justify-between gap-2 min-h-[24px]">
          <div className="flex items-center gap-2 min-w-0">
            <TeamFlag
              teamName={match.teamb?.name}
              shortName={match.teamb?.short_name}
              logoUrl={match.teamb?.logo_url}
              size="xs"
            />
            <span className="font-bold text-[13px] text-gray-900 tracking-tight truncate">
              {match.teamb?.short_name || match.teamb?.name}
            </span>
          </div>

          <div className="shrink-0 text-right font-numeric leading-none">
            {isUpcoming ? (
              <span className="font-live-score font-extrabold text-gray-900 text-[14.5px] tracking-tight">
                {upcomingTime}
              </span>
            ) : teamBScore.score ? (
              <span className="inline-flex items-baseline gap-1">
                {teamBScore.previous && (
                  <span className="text-[11.5px] font-medium text-gray-500">
                    {teamBScore.previous}
                  </span>
                )}
                <span className="font-live-score font-extrabold text-gray-950 text-[15px] tracking-tight">
                  {teamBScore.score}
                </span>
                {teamBScore.overs && (
                  <span className="text-[10.5px] font-medium text-gray-500">
                    {teamBScore.overs}
                  </span>
                )}
              </span>
            ) : teamBYetToBat ? (
              <span className="text-[11.5px] font-medium text-gray-500">Yet to bat</span>
            ) : null}
          </div>
        </div>
      </div>

      {/* Bottom Status / Venue Line */}
      <div className="min-h-[16px] flex items-center">
        {bottomNote ? (
          <p
            title={bottomNote}
            className="text-[11px] font-normal text-gray-700 tracking-tight truncate w-full"
          >
            <HighlightedStatusText text={bottomNote} />
          </p>
        ) : (
          <div className="h-[16px]" />
        )}
      </div>
    </Link>
  );
}

export default memo(MatchScoreCard);
