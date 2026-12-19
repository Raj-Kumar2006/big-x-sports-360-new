import BlogCarouselSection from './BlogCarouselSection';

export default function LatestBlogs() {
  return (
    <BlogCarouselSection
      badgeLabel="Sports & Cricket Wire"
      headingLead="Latest Blogs"
      headingAccent="& News"
      subtitle="Match analysis, tournament updates & breaking stories"
      allLabel="All Stories"
      actionLabel="View All Articles & Stories"
      actionTo="/news"
      sectionClassName="py-6 sm:py-7 bg-white select-none relative overflow-hidden"
    />
  );
}
