import { isCricketRelatedBlog } from '../../services/contentService';
import BlogCarouselSection from './BlogCarouselSection';

export default function CricketNews() {
  return (
    <BlogCarouselSection
      badgeLabel="Cricket Desk"
      headingLead="Cricket"
      headingAccent="News"
      subtitle="Cricket headlines, match analysis, IPL updates & breaking stories"
      allLabel="All Cricket"
      actionLabel="View All Cricket News"
      actionTo="/cricket-news"
      sectionClassName="py-6 sm:py-7 bg-[#f8fafc] border-t border-gray-200/80 select-none relative overflow-hidden"
      filterBlog={isCricketRelatedBlog}
    />
  );
}
