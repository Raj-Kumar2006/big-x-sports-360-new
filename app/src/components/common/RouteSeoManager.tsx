import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const SITE_ORIGIN = 'https://bigxsports360.com';
const GA_ID = (import.meta.env.VITE_GA_MEASUREMENT_ID || 'G-638PW4V4F2').trim();
const VALID_GA_ID = /^G-[A-Z0-9]{6,15}$/i.test(GA_ID) ? GA_ID : '';
let gaScriptLoaded = false;

function ensureGa4Loaded(measurementId: string) {
  if (!measurementId || gaScriptLoaded || typeof document === 'undefined') return;
  if (document.querySelector(`script[src*="googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}"]`)) {
    gaScriptLoaded = true;
    return;
  }
  gaScriptLoaded = true;

  const w = window as unknown as {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  };
  w.dataLayer = w.dataLayer || [];
  if (typeof w.gtag !== 'function') {
    w.gtag = function gtag(...args: unknown[]) {
      w.dataLayer!.push(args);
    };
  }
  w.gtag('js', new Date());
  w.gtag('config', measurementId, { send_page_view: false });

  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(measurementId)}`;
  document.head.appendChild(script);
}

interface SeoMeta {
  title: string;
  description: string;
  robots?: string;
}

const ROUTE_META: Record<string, SeoMeta> = {
  '/': {
    title: 'Big X Sports 360 — Live Cricket Scores, Stats & News',
    description:
      'Get live cricket scores, ball-by-ball commentary, scorecards, IPL schedules, ICC rankings, player stats & latest sports news.',
  },
  '/series': {
    title: 'Cricket Series & Tournaments — Big X Sports 360',
    description:
      'Browse international tours, T20 leagues, upcoming cricket series schedules, squads, and leaderboards on Big X Sports 360.',
  },
  '/fixtures': {
    title: 'All Cricket Fixtures (IST) — Big X Sports 360',
    description:
      'Live cricket scores, recent completed results, and upcoming match schedule in IST on Big X Sports 360.',
  },
  '/rankings': {
    title: 'ICC Cricket Rankings — Big X Sports 360',
    description:
      'ICC Test, ODI, and T20I team rankings, top batters, bowlers, all-rounders, and WTC standings on Big X Sports 360.',
  },
  '/teams': {
    title: 'Cricket Teams & Squads — Big X Sports 360',
    description:
      'Explore international and league cricket teams, upcoming fixtures, and full squad rosters on Big X Sports 360.',
  },
  '/players': {
    title: 'Cricket Player Stats & Profiles — Big X Sports 360',
    description:
      'Search cricket player profiles with Test, ODI, T20I & IPL batting and bowling career stats on Big X Sports 360.',
  },
  '/sports/ipl': {
    title: 'IPL Live Scores & Schedule — Big X Sports 360',
    description: 'Live IPL match scores, fixtures, results, and breaking IPL news on Big X Sports 360.',
  },
  '/sports/international': {
    title: 'International Cricket Scores — Big X Sports 360',
    description: 'Live Test, ODI, and T20I international cricket scores, tours, and results on Big X Sports 360.',
  },
  '/sports/bbl': {
    title: 'BBL Live Scores & Fixtures — Big X Sports 360',
    description: 'Live Big Bash League scores, match results, and schedule updates on Big X Sports 360.',
  },
  '/sports/cricket': {
    title: 'Cricket Scores, Schedule & News — Big X Sports 360',
    description: 'Complete live cricket hub with scores, fixtures, rankings, and news on Big X Sports 360.',
  },
  '/cricket-news': {
    title: 'Cricket News & Match Analysis — Big X Sports 360',
    description:
      'Latest cricket news, IPL updates, international series coverage, and breaking stories on Big X Sports 360.',
  },
  '/news': {
    title: 'Latest Sports News & Blogs — Big X Sports 360',
    description:
      'Read the latest sports articles, match previews, features, and breaking news across global sports on Big X Sports 360.',
  },
  '/about-us': {
    title: 'About Us — Big X Sports 360',
    description: 'Learn about Big X Sports 360, an independent digital cricket and sports media platform.',
  },
  '/contact-us': {
    title: 'Contact Us — Big X Sports 360',
    description: 'Get in touch with the Big X Sports 360 editorial, support, and media team.',
  },
  '/privacy-policy': {
    title: 'Privacy Policy — Big X Sports 360',
    description: 'Read the Privacy Policy and data protection practices of Big X Sports 360.',
  },
  '/policies': {
    title: 'Policies & Legal Information — Big X Sports 360',
    description: 'Terms of Use, Privacy Policy, Cookie Policy, Editorial Policy, and Disclaimer for Big X Sports 360.',
  },
};

function resolveSeoMeta(pathname: string): SeoMeta {
  if (pathname.startsWith('/admin')) {
    return {
      title: 'Admin Console — Big X Sports 360',
      description: 'Authorized administrator workspace for Big X Sports 360.',
      robots: 'noindex, nofollow, noarchive',
    };
  }
  if (ROUTE_META[pathname]) {
    return ROUTE_META[pathname];
  }
  if (pathname.startsWith('/match/')) {
    return {
      title: 'Live Cricket Scorecard & Commentary — Big X Sports 360',
      description:
        'Live scorecard, batting & bowling stats, playing XI, and ball-by-ball commentary on Big X Sports 360.',
    };
  }
  if (pathname === '/player' || pathname.startsWith('/player/')) {
    return {
      title: 'Cricket Player Profile & Career Stats — Big X Sports 360',
      description:
        'Official Test, ODI, T20I, and IPL batting & bowling career statistics and player biography on Big X Sports 360.',
    };
  }
  if (pathname.startsWith('/sports/')) {
    const slug = pathname.replace('/sports/', '').replace(/-/g, ' ').toUpperCase();
    return {
      title: `${slug} Live Scores & Updates — Big X Sports 360`,
      description: `Live ${slug} scores, fixtures, and latest sports coverage on Big X Sports 360.`,
    };
  }
  return ROUTE_META['/'];
}

function upsertMetaTag(name: string, content: string, attr: 'name' | 'property' = 'name') {
  let el = document.querySelector<HTMLMetaElement>(`meta[${attr}="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, name);
    document.head.appendChild(el);
  }
  el.content = content;
}

export default function RouteSeoManager() {
  const { pathname } = useLocation();

  useEffect(() => {
    const cleanPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '');
    const meta = resolveSeoMeta(cleanPath);
    const canonicalUrl = `${SITE_ORIGIN}${cleanPath}`;

    document.title = meta.title;
    upsertMetaTag('description', meta.description);
    upsertMetaTag('robots', meta.robots || 'index, follow');
    upsertMetaTag('og:site_name', 'Big X Sports 360', 'property');
    upsertMetaTag('og:url', canonicalUrl, 'property');
    upsertMetaTag('og:title', meta.title, 'property');
    upsertMetaTag('og:description', meta.description, 'property');
    upsertMetaTag('og:image', `${SITE_ORIGIN}/og-image.png`, 'property');
    upsertMetaTag('twitter:title', meta.title);
    upsertMetaTag('twitter:description', meta.description);
    upsertMetaTag('twitter:image', `${SITE_ORIGIN}/og-image.png`);

    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.rel = 'canonical';
      document.head.appendChild(canonical);
    }
    canonical.href = canonicalUrl;

    // Track public SPA page views via installed Google Tag / GA4 (never track /admin routes)
    if (!cleanPath.startsWith('/admin')) {
      if (VALID_GA_ID) {
        ensureGa4Loaded(VALID_GA_ID);
      }
      const w = window as unknown as {
        dataLayer?: Array<Record<string, unknown>>;
        gtag?: (...args: unknown[]) => void;
      };
      w.dataLayer = w.dataLayer || [];
      w.dataLayer.push({
        event: 'page_view',
        page_title: meta.title,
        page_location: canonicalUrl,
        page_path: cleanPath,
      });
      if (typeof w.gtag === 'function') {
        w.gtag('event', 'page_view', {
          send_to: VALID_GA_ID,
          page_title: meta.title,
          page_location: canonicalUrl,
          page_path: cleanPath,
        });
      }
    }
  }, [pathname]);

  return null;
}
