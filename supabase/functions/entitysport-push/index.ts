// Supabase Edge Function: EntitySport PUSH Webhook Receiver
// Hardened production webhook handler:
// - Fail-closed: requires ENTITYSPORT_PUSH_SECRET to be configured
// - Constant-time secret check via header or query token
// - Payload size limit (512 KB) and strict numeric match_id validation

import { createClient, type SupabaseClient } from 'jsr:@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-entitysport-secret',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

let sharedAdminClient: SupabaseClient | null = null;
function getAdminClient(): SupabaseClient {
  if (!sharedAdminClient) {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    sharedAdminClient = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return sharedAdminClient;
}

function runBackground(promise: Promise<unknown>): void {
  const safe = promise.catch(() => {});
  const runtime = (globalThis as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
  if (runtime?.waitUntil) {
    runtime.waitUntil(safe);
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'Method not allowed' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }

  try {
    const pushSecret = (Deno.env.get('ENTITYSPORT_PUSH_SECRET') || '').trim();
    if (!pushSecret) {
      return new Response(
        JSON.stringify({ ok: false, error: 'ENTITYSPORT_PUSH_SECRET is not configured on the server.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const provided =
      req.headers.get('x-entitysport-secret') ||
      new URL(req.url).searchParams.get('secret') ||
      '';
    if (!provided || !constantTimeEqual(provided, pushSecret)) {
      return new Response(JSON.stringify({ ok: false, error: 'Unauthorized push secret' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const rawText = await req.text();
    if (rawText.length > 524_288) {
      return new Response(JSON.stringify({ ok: false, error: 'Payload too large' }), {
        status: 413,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const body = JSON.parse(rawText);
    const payload = body?.response || body?.data || body;
    const rawMatchId = payload?.match_id || payload?.mid || payload?.match_info?.match_id;
    const matchId = Number(rawMatchId);

    if (!Number.isInteger(matchId) || matchId <= 0) {
      return new Response(JSON.stringify({ ok: false, error: 'Missing or invalid numeric match_id' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const supabase = getAdminClient();
    const channel = supabase.channel(`entitysport_push_${matchId}`);
    await channel.send({
      type: 'broadcast',
      event: 'match_update',
      payload,
    });
    await supabase.removeChannel(channel);

    // If PUSH delivers a full match snapshot, warm shared L2 cache immediately without delaying ACK
    if (payload?.match_info && (payload?.live || payload?.scorecard)) {
      const ts = Date.now();
      runBackground(
        supabase
          .from('cricket_api_cache')
          .upsert(
            {
              cache_key: `/matches/${matchId}/info`,
              endpoint: `/matches/${matchId}/info`,
              payload,
              etag: null,
              expires_at: new Date(ts + 2000).toISOString(),
              stale_until: new Date(ts + 900_000).toISOString(),
              last_error: null,
              updated_at: new Date(ts).toISOString(),
            },
            { onConflict: 'cache_key' }
          )
          .then(() => {})
      );
    }

    return new Response(JSON.stringify({ ok: true, match_id: matchId }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: 'Push handler error' }),
      {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      }
    );
  }
});
