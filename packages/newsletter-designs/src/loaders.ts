import type { NewsletterDesign } from '@nessie/schemas'

/*
 * Every design by id, each its own module loaded when asked for, so a
 * bundler makes one chunk a design and nothing loads a design nobody opened.
 * Adding a design is adding its file under catalogue/ and its line here;
 * test/catalogue.test.ts fails when the two disagree.
 */

type Module = { default: NewsletterDesign }

export const NEWSLETTER_DESIGN_LOADERS = {
  'after-the-event': (): Promise<Module> => import('./catalogue/after-the-event.js'),
  'appointment-reminder': (): Promise<Module> => import('./catalogue/appointment-reminder.js'),
  'back-in-stock': (): Promise<Module> => import('./catalogue/back-in-stock.js'),
  'case-study': (): Promise<Module> => import('./catalogue/case-study.js'),
  'charity-appeal': (): Promise<Module> => import('./catalogue/charity-appeal.js'),
  'class-timetable': (): Promise<Module> => import('./catalogue/class-timetable.js'),
  'club-newsletter': (): Promise<Module> => import('./catalogue/club-newsletter.js'),
  'community-bulletin': (): Promise<Module> => import('./catalogue/community-bulletin.js'),
  'company-update': (): Promise<Module> => import('./catalogue/company-update.js'),
  'conference-programme': (): Promise<Module> => import('./catalogue/conference-programme.js'),
  'course-launch': (): Promise<Module> => import('./catalogue/course-launch.js'),
  'event-invite': (): Promise<Module> => import('./catalogue/event-invite.js'),
  'festive-greetings': (): Promise<Module> => import('./catalogue/festive-greetings.js'),
  'flash-sale': (): Promise<Module> => import('./catalogue/flash-sale.js'),
  'founder-letter': (): Promise<Module> => import('./catalogue/founder-letter.js'),
  'full-edition': (): Promise<Module> => import('./catalogue/full-edition.js'),
  'gift-guide': (): Promise<Module> => import('./catalogue/gift-guide.js'),
  'interview': (): Promise<Module> => import('./catalogue/interview.js'),
  'last-chance': (): Promise<Module> => import('./catalogue/last-chance.js'),
  'long-read': (): Promise<Module> => import('./catalogue/long-read.js'),
  'lookbook': (): Promise<Module> => import('./catalogue/lookbook.js'),
  'loyalty-reward': (): Promise<Module> => import('./catalogue/loyalty-reward.js'),
  'magazine-cover': (): Promise<Module> => import('./catalogue/magazine-cover.js'),
  'maker-spotlight': (): Promise<Module> => import('./catalogue/maker-spotlight.js'),
  'meet-the-team': (): Promise<Module> => import('./catalogue/meet-the-team.js'),
  'menu-of-the-week': (): Promise<Module> => import('./catalogue/menu-of-the-week.js'),
  'monthly-report': (): Promise<Module> => import('./catalogue/monthly-report.js'),
  'morning-brief': (): Promise<Module> => import('./catalogue/morning-brief.js'),
  'new-arrivals': (): Promise<Module> => import('./catalogue/new-arrivals.js'),
  'open-day': (): Promise<Module> => import('./catalogue/open-day.js'),
  'photo-essay': (): Promise<Module> => import('./catalogue/photo-essay.js'),
  'plain-note': (): Promise<Module> => import('./catalogue/plain-note.js'),
  'price-list': (): Promise<Module> => import('./catalogue/price-list.js'),
  'product-launch': (): Promise<Module> => import('./catalogue/product-launch.js'),
  'project-showcase': (): Promise<Module> => import('./catalogue/project-showcase.js'),
  'property-listing': (): Promise<Module> => import('./catalogue/property-listing.js'),
  'reading-list': (): Promise<Module> => import('./catalogue/reading-list.js'),
  'recipe-card': (): Promise<Module> => import('./catalogue/recipe-card.js'),
  'refer-a-friend': (): Promise<Module> => import('./catalogue/refer-a-friend.js'),
  'release-notes': (): Promise<Module> => import('./catalogue/release-notes.js'),
  'save-the-date': (): Promise<Module> => import('./catalogue/save-the-date.js'),
  'seasonal-offer': (): Promise<Module> => import('./catalogue/seasonal-offer.js'),
  'service-notice': (): Promise<Module> => import('./catalogue/service-notice.js'),
  'tips-and-advice': (): Promise<Module> => import('./catalogue/tips-and-advice.js'),
  'travel-dispatch': (): Promise<Module> => import('./catalogue/travel-dispatch.js'),
  'webinar': (): Promise<Module> => import('./catalogue/webinar.js'),
  'weekly-roundup': (): Promise<Module> => import('./catalogue/weekly-roundup.js'),
  'welcome-aboard': (): Promise<Module> => import('./catalogue/welcome-aboard.js'),
  'wellness-journal': (): Promise<Module> => import('./catalogue/wellness-journal.js'),
  'workshop-series': (): Promise<Module> => import('./catalogue/workshop-series.js'),
  'year-in-review': (): Promise<Module> => import('./catalogue/year-in-review.js'),
} as const satisfies Record<string, () => Promise<Module>>
