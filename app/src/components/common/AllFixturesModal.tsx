import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { X, Search, Calendar } from 'lucide-react';
import MatchScoreCard from './MatchScoreCard';

interface AllFixturesModalProps {
  isOpen: boolean;
  onClose: () => void;
  matches: any[];
}

export default function AllFixturesModal({
  isOpen,
  onClose,
  matches,
}: AllFixturesModalProps) {
  const [filter, setFilter] = useState<'all' | 'live' | 'upcoming' | 'completed'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Lock background page scroll and close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, onClose]);

  const filteredList = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return matches.filter((m) => {
      if (filter === 'live' && !(m.is_live || m.status === 3)) return false;
      if (filter === 'upcoming' && !(m.is_upcoming || m.status === 1)) return false;
      if (filter === 'completed' && m.status !== 2) return false;

      if (q) {
        const compText =
          typeof m.competition === 'string'
            ? m.competition
            : m.competition?.title || '';
        const titleMatch = (m.title || '').toLowerCase().includes(q);
        const compMatch = compText.toLowerCase().includes(q);
        const teamAMatch =
          (m.teama?.name || '').toLowerCase().includes(q) ||
          (m.teama?.short_name || '').toLowerCase().includes(q);
        const teamBMatch =
          (m.teamb?.name || '').toLowerCase().includes(q) ||
          (m.teamb?.short_name || '').toLowerCase().includes(q);
        return titleMatch || compMatch || teamAMatch || teamBMatch;
      }

      return true;
    });
  }, [matches, filter, searchQuery]);

  if (!isOpen || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-xs animate-fadeIn"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="All Matches and Fixtures"
    >
      {/* Modal / Mobile Bottom Sheet */}
      <div
        className="bg-white w-full max-w-4xl max-h-[92vh] h-[92dvh] sm:h-auto sm:max-h-[88vh] rounded-t-xl sm:rounded-lg shadow-2xl flex flex-col overflow-hidden border border-slate-200/80 select-text"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Dark Broadcast Header */}
        <div className="px-4 pt-2.5 pb-3.5 sm:px-5 sm:py-4 bg-gradient-to-r from-[#0a101d] via-[#111b2e] to-[#0f172a] text-white shrink-0 border-b border-slate-800/80">
          {/* Mobile Pull Bar */}
          <div className="sm:hidden w-10 h-1 rounded-full bg-slate-600/80 mx-auto mb-2.5" />

          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0 flex-1">
              <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-md bg-red-600 text-white flex items-center justify-center shadow-sm shadow-red-600/25 shrink-0">
                <Calendar className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="text-base sm:text-lg font-extrabold tracking-tight truncate leading-snug">
                  All Matches <span className="text-red-500">&amp; Fixtures</span>
                </h2>
                <p className="text-[11px] sm:text-xs text-slate-300/85 truncate font-normal">
                  Live scores, upcoming schedule &amp; results (IST)
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-md bg-white/10 hover:bg-white/20 text-slate-200 hover:text-white flex items-center justify-center transition cursor-pointer shrink-0 active:scale-95 border border-white/10"
              aria-label="Close fixtures modal"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Filter Controls Row */}
        <div className="px-3.5 py-2.5 sm:px-5 border-b border-gray-200 bg-white flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
          {/* Clean Segmented Filter Tabs (No Count Numbers) */}
          <div className="inline-flex items-center gap-1 p-1 bg-gray-100 border border-gray-200/80 rounded-md overflow-x-auto scrollbar-hide">
            {[
              { id: 'all', label: 'All', activeClass: 'bg-red-600 text-white shadow-xs' },
              { id: 'live', label: 'Live', dot: true, activeClass: 'bg-[#0f7b3f] text-white shadow-xs' },
              { id: 'upcoming', label: 'Upcoming', activeClass: 'bg-[#1e40af] text-white shadow-xs' },
              { id: 'completed', label: 'Completed', activeClass: 'bg-[#0f172a] text-white shadow-xs' },
            ].map((tab) => {
              const isActive = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilter(tab.id as any)}
                  className={`px-3.5 py-1.5 rounded-[4px] text-xs font-bold transition-all cursor-pointer inline-flex items-center justify-center gap-1.5 shrink-0 whitespace-nowrap flex-1 sm:flex-initial ${
                    isActive
                      ? tab.activeClass
                      : 'text-gray-600 hover:text-gray-900 hover:bg-white/70'
                  }`}
                >
                  {tab.dot && (
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isActive ? 'bg-white animate-pulse' : 'bg-[#0f7b3f] animate-pulse'
                      }`}
                    />
                  )}
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>

          {/* Search Input (16px on mobile prevents iOS Safari auto-zoom) */}
          <div className="relative w-full sm:w-64 shrink-0">
            <Search className="w-3.5 h-3.5 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search"
              className="w-full h-9 pl-8.5 pr-8 bg-gray-50 border border-gray-200 rounded-md text-[16px] sm:text-xs font-medium text-gray-900 placeholder:text-gray-400 focus:outline-none focus:bg-white focus:border-gray-400 focus:ring-2 focus:ring-gray-900/5 transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 w-5 h-5 rounded bg-gray-200/80 hover:bg-gray-300 text-gray-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* Scrollable Matches List */}
        <div className="p-3.5 sm:p-5 pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto overscroll-contain flex-1 bg-[#f4f6f9]">
          {filteredList.length === 0 ? (
            <div className="text-center py-12 px-4 bg-white border border-gray-200 rounded-md text-gray-400">
              <Calendar className="w-9 h-9 mx-auto mb-2 text-gray-300" />
              <p className="text-sm font-bold text-gray-800">No matches found</p>
              <p className="text-xs text-gray-500 mt-1">
                Try switching tabs or clearing your search filter
              </p>
              {(filter !== 'all' || searchQuery) && (
                <button
                  type="button"
                  onClick={() => {
                    setFilter('all');
                    setSearchQuery('');
                  }}
                  className="mt-3.5 px-3.5 py-1.5 rounded-md bg-gray-900 hover:bg-gray-800 text-white text-xs font-bold transition cursor-pointer"
                >
                  Show all matches
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {filteredList.map((match) => (
                <MatchScoreCard
                  key={match.match_id}
                  match={match}
                  onClick={onClose}
                  className="w-full"
                />
              ))}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
