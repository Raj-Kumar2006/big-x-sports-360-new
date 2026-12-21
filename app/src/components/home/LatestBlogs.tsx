import { isCricketRelatedBlog } from '../../services/contentService';
import type { Blog } from '../../types';
import BlogCarouselSection from './BlogCarouselSection';

const isNonCricketBlog = (blog: Blog) => !isCricketRelatedBlog(blog);

export default function LatestBlogs() {
  return (
    <BlogCarouselSection
      badgeLabel="Sports News"
      headingLead="Latest Blogs"
      headingAccent="& News"
      subtitle="Sports updates, tournament coverage & breaking stories"
      allLabel="All Stories"
      actionLabel="View All Articles & Stories"
      actionTo="/news"
      sectionClassName="py-6 sm:py-7 bg-white select-none relative overflow-hidden"
      filterBlog={isNonCricketBlog}
      hideWhenEmpty
    />
  );
}
