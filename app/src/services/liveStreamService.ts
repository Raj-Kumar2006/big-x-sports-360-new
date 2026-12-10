// Real-Time Live Stream Engine for EntitySport Cricket Exchange
// Combines: Supabase Realtime PUSH webhook channel + visibility/network-aware smart polling via cricket-proxy.
// Zero private cricket tokens ever touch client JavaScript or WebSocket URLs.

import { supabase } from '../lib/supabase';
import { getMatchBallEvent, getMatchOdds } from './cricketApi';
import type { MatchOddsResponse } from '../types';

export type StreamTransport = 'push' | 'live-poll' | 'idle';

export interface LiveStreamPayload {
  match_id: number | string;
  ball_event?: string;
  live_odds?: MatchOddsResponse['live_odds'];
  session_odds?: MatchOddsResponse['session_odds'];
  raw?: any;
  receivedAt: number;
  source: StreamTransport;
}

export interface MatchStreamHandlers {
  onBallEvent?: (eventText: string, source: StreamTransport) => void;
  onOddsUpdate?: (odds: MatchOddsResponse, source: StreamTransport) => void;
  onPushPayload?: (payload: LiveStreamPayload) => void;
  onTransportChange?: (transport: StreamTransport) => void;
}

export interface LiveStreamSubscription {
  unsubscribe: () => void;
  getTransport: () => StreamTransport;
}

/**
 * Subscribe to real-time updates for a cricket match across secure transports:
 * 1. EntitySport PUSH Webhook stream via Supabase Realtime (`entitysport_push_<match_id>`)
 * 2. Smart visibility & offline-aware polling via shared-cache `cricket-proxy`
 */
export function subscribeToMatchLiveStream(
  matchId: number | string,
  isLiveMatch: boolean,
  handlers: MatchStreamHandlers
): LiveStreamSubscription {
  const numericId = Number(matchId);
  let closed = false;
  let transport: StreamTransport = isLiveMatch ? 'live-poll' : 'idle';
  let ballTimer: ReturnType<typeof setInterval> | null = null;
  let oddsTimer: ReturnType<typeof setInterval> | null = null;
  let lastBallEvent = '';

  const notifyTransport = (next: StreamTransport) => {
    transport = next;
    handlers.onTransportChange?.(next);
  };

  const canPollNow = () => {
    if (closed || !isLiveMatch) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
    return true;
  };

  // Emit an incoming real-time payload (from PUSH webhook)
  const handleRealtimeMessage = (rawData: any, source: StreamTransport) => {
    if (closed || !rawData || typeof rawData !== 'object') return;
    const payload = rawData.response || rawData.data || rawData;
    const msgMatchId = Number(payload.match_id || payload.mid || payload.match_info?.match_id);
    if (msgMatchId && numericId && msgMatchId !== numericId) return;

    const ballText =
      typeof payload.ball_event === 'string'
        ? payload.ball_event
        : typeof payload.event === 'string'
          ? payload.event
          : '';
    if (ballText && ballText !== lastBallEvent) {
      lastBallEvent = ballText;
      handlers.onBallEvent?.(ballText, source);
    }

    if (payload.live_odds || payload.session_odds) {
      handlers.onOddsUpdate?.(
        {
          match_info: payload.match_info,
          live_odds: payload.live_odds,
          session_odds: payload.session_odds,
        },
        source
      );
    }

    handlers.onPushPayload?.({
      match_id: numericId || msgMatchId,
      ball_event: ballText || undefined,
      live_odds: payload.live_odds,
      session_odds: payload.session_odds,
      raw: payload,
      receivedAt: Date.now(),
      source,
    });
  };

  // 1. EntitySport PUSH Data listener via Supabase Realtime (live matches only)
  const pushChannel = isLiveMatch
    ? supabase
        .channel(`entitysport_push_${matchId}`)
        .on('broadcast', { event: 'match_update' }, (msg) => {
          if (closed) return;
          notifyTransport('push');
          handleRealtimeMessage(msg.payload, 'push');
        })
        .subscribe()
    : null;

  // 2. Smart Ball Event & Live Odds sync via shared-cache proxy when match is live
  const syncBallEventOnce = async () => {
    if (!canPollNow()) return;
    try {
      const res = await getMatchBallEvent(matchId);
      if (!closed && res?.ball_event && res.ball_event !== lastBallEvent) {
        lastBallEvent = res.ball_event;
        handlers.onBallEvent?.(res.ball_event, transport);
      }
    } catch {
      // Ignore transient ball-event errors
    }
  };

  const syncOddsOnce = async () => {
    if (!canPollNow()) return;
    try {
      const odds = await getMatchOdds(matchId);
      if (!closed && odds) {
        handlers.onOddsUpdate?.(odds, transport);
      }
    } catch {
      // Ignore transient odds errors
    }
  };

  const handleVisibilityChange = () => {
    if (canPollNow()) {
      void syncBallEventOnce();
    }
  };

  if (isLiveMatch) {
    notifyTransport('live-poll');
    void syncBallEventOnce();
    void syncOddsOnce();
    ballTimer = setInterval(syncBallEventOnce, 20000);
    oddsTimer = setInterval(syncOddsOnce, 25000);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
  } else {
    notifyTransport('idle');
  }

  return {
    getTransport: () => transport,
    unsubscribe: () => {
      closed = true;
      if (ballTimer) clearInterval(ballTimer);
      if (oddsTimer) clearInterval(oddsTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      if (pushChannel) {
        void supabase.removeChannel(pushChannel);
      }
    },
  };
}
