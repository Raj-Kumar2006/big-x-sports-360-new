import { lazy, Suspense } from 'react';
import HeroBanner from '../components/home/HeroBanner';
import LiveScores from '../components/home/LiveScores';
import CricketNews from '../components/home/CricketNews';
import PopularTournaments from '../components/home/PopularTournaments';
import OtherSports from '../components/home/OtherSports';

const LatestBlogs = lazy(() => import('../components/home/LatestBlogs'));
const NewsPortalPromo = lazy(() => import('../components/home/NewsPortalPromo'));
const LatestVideos = lazy(() => import('../components/home/LatestVideos'));
const SocialNewsletter = lazy(() => import('../components/home/SocialNewsletter'));

function SectionPlaceholder({ height = 'h-64' }: { height?: string }) {
  return (
    <div className="max-w-[1480px] mx-auto px-3 sm:px-5 lg:px-6 py-4">
      <div className={`w-full ${height} rounded-md bg-slate-100/70`} />
    </div>
  );
}

export default function HomePage() {
  return (
    <div className="min-h-screen">
      <HeroBanner />
      <LiveScores />
      <CricketNews />
      <PopularTournaments />
      <OtherSports />
      <Suspense fallback={<SectionPlaceholder height="h-72" />}>
        <LatestBlogs />
      </Suspense>
      <Suspense fallback={<SectionPlaceholder height="h-28" />}>
        <NewsPortalPromo />
      </Suspense>
      <Suspense fallback={<SectionPlaceholder height="h-72" />}>
        <LatestVideos />
      </Suspense>
      <Suspense fallback={<SectionPlaceholder height="h-44" />}>
        <SocialNewsletter />
      </Suspense>
    </div>
  );
}
