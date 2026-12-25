// Real-Time Live Stream Engine for EntitySport Cricket Exchange
// Combines: Supabase Realtime PUSH webhook channel + visibility/network-aware smart polling via cricket-proxy.
// Zero private cricket tokens ever touch client JavaScript or WebSocket URLs.

import { supabase } from '../lib/supabase';
import { getMatchBallEvent, getMatchOdds } from './cricketApi';
import { IS_MATCH_ODDS_ENABLED } from '../lib/cricketUtils';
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
  onReconnect?: () => void;
}

export interface LiveStreamSubscription {
  unsubscribe: () => void;
  getTransport: () => StreamTransport;
}

/**
 * Subscribe to real-time updates for a cricket match across secure transports:
 * 1. EntitySport PUSH & Edge Proxy Broadcast stream via Supabase Realtime (`entitysport_push_<match_id>`)
 *    with automatic reconnection and resynchronization on drop/timeout.
 * 2. Non-overlapping visibility & offline-aware 1s polling via shared-cache `cricket-proxy`
 */
export function subscribeToMatchLiveStream(
  matchId: number | string,
  isLiveMatch: boolean,
  handlers: MatchStreamHandlers
): LiveStreamSubscription {
  const numericId = Number(matchId);
  let closed = false;
  let transport: StreamTransport = isLiveMatch ? 'live-poll' : 'idle';
  let ballTimer: ReturnType<typeof setTimeout> | null = null;
  let oddsTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let ballInFlight = false;
  let oddsInFlight = false;
  let lastBallEvent = '';
  let reconnectAttempt = 0;
  let wasDisconnected = false;
  let activePushChannel: ReturnType<typeof supabase.channel> | null = null;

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

  // Emit an incoming real-time payload (from PUSH webhook or proxy upstream broadcast)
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

  const connectPushChannel = () => {
    if (closed || !isLiveMatch) return;
    if (activePushChannel) {
      void supabase.removeChannel(activePushChannel);
      activePushChannel = null;
    }

    const channel = supabase
      .channel(`entitysport_push_${matchId}`)
      .on('broadcast', { event: 'match_update' }, (msg) => {
        if (closed) return;
        notifyTransport('push');
        handleRealtimeMessage(msg.payload, 'push');
      })
      .subscribe((status) => {
        if (closed) return;
        if (status === 'SUBSCRIBED') {
          const recovered = wasDisconnected;
          wasDisconnected = false;
          reconnectAttempt = 0;
          if (recovered) {
            handlers.onReconnect?.();
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          wasDisconnected = true;
          notifyTransport('live-poll');
          if (!reconnectTimer) {
            const backoffMs = Math.min(8_000, 1_000 * Math.pow(2, reconnectAttempt));
            reconnectAttempt += 1;
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              connectPushChannel();
            }, backoffMs);
          }
        }
      });

    activePushChannel = channel;
  };

  // 2. Non-overlapping 1s Ball Event & 2s Live Odds sync via shared-cache proxy when match is live
  const scheduleBallPoll = (delayMs = 1_000) => {
    if (closed || !isLiveMatch) return;
    if (ballTimer) clearTimeout(ballTimer);
    ballTimer = setTimeout(() => {
      void syncBallEventOnce();
    }, delayMs);
  };

  const scheduleOddsPoll = (delayMs = 2_000) => {
    if (closed || !isLiveMatch) return;
    if (oddsTimer) clearTimeout(oddsTimer);
    oddsTimer = setTimeout(() => {
      void syncOddsOnce();
    }, delayMs);
  };

  const syncBallEventOnce = async () => {
    if (closed || !isLiveMatch) return;
    if (!canPollNow() || ballInFlight) {
      scheduleBallPoll(1_000);
      return;
    }
    ballInFlight = true;
    try {
      const res = await getMatchBallEvent(matchId);
      if (!closed && res?.ball_event && res.ball_event !== lastBallEvent) {
        lastBallEvent = res.ball_event;
        handlers.onBallEvent?.(res.ball_event, transport);
      }
    } catch {
      // Ignore transient ball-event errors
    } finally {
      ballInFlight = false;
      scheduleBallPoll(1_000);
    }
  };

  const syncOddsOnce = async () => {
    if (closed || !isLiveMatch || !IS_MATCH_ODDS_ENABLED || !handlers.onOddsUpdate) return;
    if (!canPollNow() || oddsInFlight) {
      scheduleOddsPoll(2_000);
      return;
    }
    oddsInFlight = true;
    try {
      const odds = await getMatchOdds(matchId);
      if (!closed && odds) {
        handlers.onOddsUpdate?.(odds, transport);
      }
    } catch {
      // Ignore transient odds errors
    } finally {
      oddsInFlight = false;
      scheduleOddsPoll(2_000);
    }
  };

  const handleResume = () => {
    if (canPollNow()) {
      connectPushChannel();
      void syncBallEventOnce();
      void syncOddsOnce();
      handlers.onReconnect?.();
    }
  };

  if (isLiveMatch) {
    notifyTransport('live-poll');
    connectPushChannel();
    void syncBallEventOnce();
    void syncOddsOnce();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleResume);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('online', handleResume);
    }
  } else {
    notifyTransport('idle');
  }

  return {
    getTransport: () => transport,
    unsubscribe: () => {
      closed = true;
      if (ballTimer) clearTimeout(ballTimer);
      if (oddsTimer) clearTimeout(oddsTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleResume);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('online', handleResume);
      }
      if (activePushChannel) {
        void supabase.removeChannel(activePushChannel);
      }
    },
  };
}

/**
 * Subscribe to real-time live match list updates pushed from server over Supabase Realtime
 * with automatic reconnection on disconnect.
 */
export function subscribeToLiveMatchesStream(
  onItemsUpdate: (items: any[]) => void,
  onReconnect?: () => void
): () => void {
  let closed = false;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let reconnectAttempt = 0;
  let wasDisconnected = false;
  let activeChannel: ReturnType<typeof supabase.channel> | null = null;

  const connect = () => {
    if (closed) return;
    if (activeChannel) {
      void supabase.removeChannel(activeChannel);
      activeChannel = null;
    }
    const ch = supabase
      .channel('entitysport_live_matches')
      .on('broadcast', { event: 'live_list_update' }, (msg) => {
        if (closed) return;
        const payload = msg?.payload;
        const items = Array.isArray(payload?.items)
          ? payload.items
          : Array.isArray(payload?.response?.items)
            ? payload.response.items
            : null;
        if (items && items.length > 0) {
          onItemsUpdate(items);
        }
      })
      .subscribe((status) => {
        if (closed) return;
        if (status === 'SUBSCRIBED') {
          const recovered = wasDisconnected;
          wasDisconnected = false;
          reconnectAttempt = 0;
          if (recovered) onReconnect?.();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          wasDisconnected = true;
          if (!reconnectTimer) {
            const backoffMs = Math.min(8_000, 1_000 * Math.pow(2, reconnectAttempt));
            reconnectAttempt += 1;
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              connect();
            }, backoffMs);
          }
        }
      });
    activeChannel = ch;
  };

  connect();

  return () => {
    closed = true;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    if (activeChannel) {
      void supabase.removeChannel(activeChannel);
    }
  };
}

/**
 * Lightweight Realtime-only subscriber for homepage match cards (`entitysport_push_<match_id>`).
 */
export function subscribeToMatchPushUpdates(
  matchIds: number[],
  onMatchPayload: (matchId: number, payload: any) => void
): () => void {
  const uniqueIds = Array.from(new Set(matchIds.filter((id) => Number.isInteger(id) && id > 0))).slice(0, 6);
  if (uniqueIds.length === 0) return () => {};
  let closed = false;
  const channels = uniqueIds.map((id) =>
    supabase
      .channel(`entitysport_push_${id}`)
      .on('broadcast', { event: 'match_update' }, (msg) => {
        if (!closed && msg?.payload) {
          onMatchPayload(id, msg.payload);
        }
      })
      .subscribe()
  );
  return () => {
    closed = true;
    channels.forEach((ch) => {
      void supabase.removeChannel(ch);
    });
  };
}
