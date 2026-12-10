-- ============================================================
-- BIG X SPORTS 360 — HARDENED PRODUCTION SUPABASE SQL SCHEMA
-- Idempotent migration: safe to run in Supabase SQL Editor.
-- Enforces strict Least Privilege, Admin RBAC RLS, Storage limits,
-- and Shared Persistent Cricket API Caching & Quota Monitoring.
-- ============================================================

-- 1. Required extensions
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. Tables
CREATE TABLE IF NOT EXISTS public.banners (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title TEXT,
    image_path TEXT NOT NULL,
    target_url TEXT,
    display_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.tournaments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title TEXT NOT NULL,
    image_path TEXT NOT NULL,
    redirect_url TEXT NOT NULL,
    display_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.blogs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    original_url TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    thumbnail_url TEXT,
    category TEXT,
    published BOOLEAN NOT NULL DEFAULT true,
    published_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.videos (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    youtube_url TEXT NOT NULL,
    youtube_video_id TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT,
    thumbnail_url TEXT,
    category TEXT NOT NULL DEFAULT 'Highlights',
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.social_links (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    platform TEXT NOT NULL UNIQUE,
    url TEXT NOT NULL,
    display_order INTEGER NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.website_settings (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    setting_key TEXT NOT NULL UNIQUE,
    setting_value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.admin_profiles (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE UNIQUE,
    role TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'superadmin')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.newsletter_subscribers (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email TEXT NOT NULL UNIQUE CHECK (
        char_length(email) BETWEEN 5 AND 254
        AND email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    ),
    subscribed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS public.activity_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    action_type TEXT NOT NULL,
    entity_type TEXT NOT NULL,
    entity_title TEXT NOT NULL,
    entity_id TEXT,
    details TEXT,
    status TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Shared persistent Cricket API cache (read-through across all visitors via Edge proxy)
CREATE TABLE IF NOT EXISTS public.cricket_api_cache (
    cache_key TEXT PRIMARY KEY,
    endpoint TEXT NOT NULL,
    payload JSONB NOT NULL,
    etag TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    stale_until TIMESTAMPTZ NOT NULL,
    hit_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Backend-configurable smart cache TTLs & quota guard (Section 9 & 16)
CREATE TABLE IF NOT EXISTS public.cricket_cache_config (
    endpoint_group TEXT PRIMARY KEY,
    ttl_seconds INTEGER NOT NULL CHECK (ttl_seconds >= 5),
    stale_seconds INTEGER NOT NULL CHECK (stale_seconds >= 30),
    daily_quota_limit INTEGER NOT NULL DEFAULT 50000,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.cricket_cache_config (endpoint_group, ttl_seconds, stale_seconds, daily_quota_limit) VALUES
    ('live_scores', 20, 600, 50000),
    ('live_commentary', 20, 600, 50000),
    ('live_scorecard', 30, 900, 50000),
    ('live_ball_event', 15, 300, 50000),
    ('live_odds', 20, 300, 50000),
    ('upcoming_matches', 900, 7200, 50000),
    ('completed_matches', 86400, 604800, 50000),
    ('playing_xi', 300, 3600, 50000),
    ('player_stats', 86400, 604800, 50000),
    ('rankings', 86400, 604800, 50000),
    ('competitions', 21600, 86400, 50000),
    ('team_info', 604800, 2592000, 50000)
ON CONFLICT (endpoint_group) DO NOTHING;

-- Daily Cricket API & Cache telemetry (Monitoring & Cost Control)
CREATE TABLE IF NOT EXISTS public.cricket_api_metrics (
    metric_date DATE PRIMARY KEY DEFAULT CURRENT_DATE,
    upstream_hits INTEGER NOT NULL DEFAULT 0,
    cache_hits INTEGER NOT NULL DEFAULT 0,
    stale_serves INTEGER NOT NULL DEFAULT 0,
    error_count INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Server-side Admin Auth rate limits & 5-minute lockout (service_role only)
CREATE TABLE IF NOT EXISTS public.admin_auth_rate_limits (
    rate_key TEXT PRIMARY KEY,
    failures INTEGER NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    window_reset_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Single-use Admin OTP consumed nonces (service_role only)
CREATE TABLE IF NOT EXISTS public.admin_otp_used_nonces (
    nonce TEXT PRIMARY KEY,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_otp_nonces_expires ON public.admin_otp_used_nonces (expires_at);

-- 3. Performance Indexes
CREATE INDEX IF NOT EXISTS idx_banners_active_order ON public.banners (is_active, display_order);
CREATE INDEX IF NOT EXISTS idx_tournaments_active_order ON public.tournaments (is_active, display_order);
CREATE INDEX IF NOT EXISTS idx_blogs_published_date ON public.blogs (published, published_at DESC);
CREATE INDEX IF NOT EXISTS idx_videos_active_date ON public.videos (is_active, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_active_order ON public.social_links (is_active, display_order);
CREATE INDEX IF NOT EXISTS idx_cricket_cache_expires ON public.cricket_api_cache (expires_at);
CREATE INDEX IF NOT EXISTS idx_activity_logs_created ON public.activity_logs (created_at DESC);

-- 4. RBAC Helper Functions (SECURITY DEFINER with locked search_path)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.admin_profiles
        WHERE user_id = auth.uid()
          AND role IN ('admin', 'superadmin')
    );
$$;

CREATE OR REPLACE FUNCTION public.is_superadmin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.admin_profiles
        WHERE user_id = auth.uid()
          AND role = 'superadmin'
    );
$$;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_superadmin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_superadmin() TO authenticated, service_role;

-- 5. Least-Privilege Schema & Table Grants
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- Public anon role: read-only on public display tables, insert-only on newsletter
GRANT SELECT ON public.banners, public.tournaments, public.blogs, public.videos, public.social_links, public.website_settings TO anon;
GRANT INSERT ON public.newsletter_subscribers TO anon;

-- Authenticated role: RLS policies further restrict to verified admins
GRANT SELECT, INSERT, UPDATE, DELETE ON public.banners, public.tournaments, public.blogs, public.videos, public.social_links, public.website_settings, public.newsletter_subscribers, public.activity_logs, public.cricket_cache_config TO authenticated;
GRANT SELECT ON public.admin_profiles, public.cricket_api_cache, public.cricket_api_metrics TO authenticated;
GRANT INSERT, UPDATE, DELETE ON public.admin_profiles TO authenticated;

-- Service role: full server-side access (Edge Functions)
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 6. Enable Row Level Security (RLS) on ALL tables
ALTER TABLE public.banners ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tournaments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.blogs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.social_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.website_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.activity_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cricket_api_cache ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cricket_cache_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.cricket_api_metrics ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_auth_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_otp_used_nonces ENABLE ROW LEVEL SECURITY;

-- Drop any legacy permissive policies cleanly
DO $$
BEGIN
    DROP POLICY IF EXISTS "Public read active banners" ON public.banners;
    DROP POLICY IF EXISTS "Allow manage banners" ON public.banners;
    DROP POLICY IF EXISTS "Admin manage banners" ON public.banners;

    DROP POLICY IF EXISTS "Public read active tournaments" ON public.tournaments;
    DROP POLICY IF EXISTS "Allow manage tournaments" ON public.tournaments;
    DROP POLICY IF EXISTS "Admin manage tournaments" ON public.tournaments;

    DROP POLICY IF EXISTS "Public read published blogs" ON public.blogs;
    DROP POLICY IF EXISTS "Allow manage blogs" ON public.blogs;
    DROP POLICY IF EXISTS "Admin manage blogs" ON public.blogs;

    DROP POLICY IF EXISTS "Public read active videos" ON public.videos;
    DROP POLICY IF EXISTS "Allow manage videos" ON public.videos;
    DROP POLICY IF EXISTS "Admin manage videos" ON public.videos;

    DROP POLICY IF EXISTS "Public read active social_links" ON public.social_links;
    DROP POLICY IF EXISTS "Allow manage social_links" ON public.social_links;
    DROP POLICY IF EXISTS "Admin manage social_links" ON public.social_links;

    DROP POLICY IF EXISTS "Public read website_settings" ON public.website_settings;
    DROP POLICY IF EXISTS "Public read safe website_settings" ON public.website_settings;
    DROP POLICY IF EXISTS "Allow manage website_settings" ON public.website_settings;
    DROP POLICY IF EXISTS "Admin manage website_settings" ON public.website_settings;

    DROP POLICY IF EXISTS "Public insert newsletter_subscribers" ON public.newsletter_subscribers;
    DROP POLICY IF EXISTS "Allow manage newsletter" ON public.newsletter_subscribers;
    DROP POLICY IF EXISTS "Admin manage newsletter" ON public.newsletter_subscribers;

    DROP POLICY IF EXISTS "Read admin_profiles" ON public.admin_profiles;
    DROP POLICY IF EXISTS "Read own admin_profile" ON public.admin_profiles;
    DROP POLICY IF EXISTS "Admin manage admin_profiles" ON public.admin_profiles;
    DROP POLICY IF EXISTS "Superadmin manage admin_profiles" ON public.admin_profiles;

    DROP POLICY IF EXISTS "Public read activity_logs" ON public.activity_logs;
    DROP POLICY IF EXISTS "Allow manage activity_logs" ON public.activity_logs;
    DROP POLICY IF EXISTS "Admin manage activity_logs" ON public.activity_logs;

    DROP POLICY IF EXISTS "Admin read cricket_api_cache" ON public.cricket_api_cache;
    DROP POLICY IF EXISTS "Admin manage cricket_cache_config" ON public.cricket_cache_config;
    DROP POLICY IF EXISTS "Admin read cricket_api_metrics" ON public.cricket_api_metrics;
END $$;

-- Banners: public sees active only; verified admins manage all
CREATE POLICY "Public read active banners" ON public.banners
    FOR SELECT TO anon, authenticated
    USING (is_active = true OR public.is_admin());

CREATE POLICY "Admin manage banners" ON public.banners
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Tournaments: public sees active only; verified admins manage all
CREATE POLICY "Public read active tournaments" ON public.tournaments
    FOR SELECT TO anon, authenticated
    USING (is_active = true OR public.is_admin());

CREATE POLICY "Admin manage tournaments" ON public.tournaments
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Blogs: public sees published only; verified admins manage all
CREATE POLICY "Public read published blogs" ON public.blogs
    FOR SELECT TO anon, authenticated
    USING (published = true OR public.is_admin());

CREATE POLICY "Admin manage blogs" ON public.blogs
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Videos: public sees active only; verified admins manage all
CREATE POLICY "Public read active videos" ON public.videos
    FOR SELECT TO anon, authenticated
    USING (is_active = true OR public.is_admin());

CREATE POLICY "Admin manage videos" ON public.videos
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Social Links: public sees active only; verified admins manage all
CREATE POLICY "Public read active social_links" ON public.social_links
    FOR SELECT TO anon, authenticated
    USING (is_active = true OR public.is_admin());

CREATE POLICY "Admin manage social_links" ON public.social_links
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Website Settings: CRITICAL — public may ONLY read explicitly safe display keys!
-- Sensitive keys like 'admin_security_pin' and 'admin_activity_logs' are strictly restricted to verified admins.
CREATE POLICY "Public read safe website_settings" ON public.website_settings
    FOR SELECT TO anon, authenticated
    USING (
        setting_key IN ('footer_description', 'copyright_text', 'footer_links', 'other_sports_items')
        OR public.is_admin()
    );

CREATE POLICY "Admin manage website_settings" ON public.website_settings
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Newsletter Subscribers: public can subscribe valid emails; verified admins can read/manage
CREATE POLICY "Public insert newsletter_subscribers" ON public.newsletter_subscribers
    FOR INSERT TO anon, authenticated
    WITH CHECK (
        is_active = true
        AND char_length(email) BETWEEN 5 AND 254
        AND email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
    );

CREATE POLICY "Admin manage newsletter" ON public.newsletter_subscribers
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Admin Profiles: users may ONLY read their own row (prevents enumeration & privilege escalation);
-- only superadmins may mutate roles.
CREATE POLICY "Read own admin_profile" ON public.admin_profiles
    FOR SELECT TO authenticated
    USING (user_id = auth.uid() OR public.is_superadmin());

CREATE POLICY "Superadmin manage admin_profiles" ON public.admin_profiles
    FOR ALL TO authenticated
    USING (public.is_superadmin()) WITH CHECK (public.is_superadmin());

-- Activity Logs: verified admins only
CREATE POLICY "Admin manage activity_logs" ON public.activity_logs
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

-- Cricket Cache / Config / Metrics: written by Edge Function service_role; readable/configurable by verified admins
CREATE POLICY "Admin read cricket_api_cache" ON public.cricket_api_cache
    FOR SELECT TO authenticated
    USING (public.is_admin());

CREATE POLICY "Admin manage cricket_cache_config" ON public.cricket_cache_config
    FOR ALL TO authenticated
    USING (public.is_admin()) WITH CHECK (public.is_admin());

CREATE POLICY "Admin read cricket_api_metrics" ON public.cricket_api_metrics
    FOR SELECT TO authenticated
    USING (public.is_admin());

-- 7. Storage Buckets & Policies (5 MB Limit + Raster Image MIME Allowlist)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES
('banners', 'banners', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
('tournaments', 'tournaments', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
('media', 'media', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
ON CONFLICT (id) DO UPDATE SET
    public = true,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

DO $$
BEGIN
    DROP POLICY IF EXISTS "Public Read Storage" ON storage.objects;
    DROP POLICY IF EXISTS "Admin Insert Storage" ON storage.objects;
    DROP POLICY IF EXISTS "Admin Update Storage" ON storage.objects;
    DROP POLICY IF EXISTS "Admin Delete Storage" ON storage.objects;
END $$;

CREATE POLICY "Public Read Storage" ON storage.objects
    FOR SELECT TO public
    USING (bucket_id IN ('banners', 'tournaments', 'media'));

CREATE POLICY "Admin Insert Storage" ON storage.objects
    FOR INSERT TO authenticated
    WITH CHECK (bucket_id IN ('banners', 'tournaments', 'media') AND public.is_admin());

CREATE POLICY "Admin Update Storage" ON storage.objects
    FOR UPDATE TO authenticated
    USING (bucket_id IN ('banners', 'tournaments', 'media') AND public.is_admin());

CREATE POLICY "Admin Delete Storage" ON storage.objects
    FOR DELETE TO authenticated
    USING (bucket_id IN ('banners', 'tournaments', 'media') AND public.is_admin());
