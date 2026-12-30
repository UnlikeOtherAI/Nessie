import { Assistant } from './home/assistant'
import { AiBand } from './home/blocks'
import { FinalCta, Footer, StatsBand, Stories } from './home/closing'
import { Control } from './home/control'
import { CookieBar, Header } from './home/header'
import { Hero } from './home/hero'
import { NewsletterSignup } from './home/newsletter-signup'
import { PeopleBack } from './home/people-back'
import { Pricing } from './home/pricing'
import { RegionBadge } from './home/region-badge'
import { Departments } from './home/sales'
import { Suite } from './home/suite'
import { Supporters } from './home/supporters'
import { Industries } from './industries/grid'
import { UnderTheHood } from './home/under-the-hood'
import { Wave } from './home/wave'
import { SignedInTeams } from './signed-in-teams/SignedInTeams'
import { SupportChat } from './home/support-chat'
import type { Namespace } from './i18n/catalog'

/** The catalogs the homepage renders from. */
export const homeNamespaces: Namespace[] = [
  'common', 'pageMeta', 'demos', 'hero', 'home', 'industryIndex', 'newsletter', 'scenes', 'signedInTeams',
]

// Waves only ever sit on the bottom edge of a dark section; a dark section's
// top edge is straight.
const light = '#fff'

export function App({ apiOrigin }: { apiOrigin: string }) {
  return (
    <>
      <Header />
      <main>
        {/* Where this visitor's data would live, for the visitors a region serves. */}
        <RegionBadge apiOrigin={apiOrigin} />
        {/* Before the pitch, for anyone who already has somewhere to be. */}
        <SignedInTeams />
        <Hero apiOrigin={apiOrigin} />
        {/* The companies whose startup programmes back us, straight under the fold. */}
        <Supporters />
        {/* What the product does for a business, before how it does it. */}
        <Suite />
        <Assistant />
        <Departments />
        <Industries />
        <AiBand />
        <Wave bottom={light} top="var(--n-ink)" />
        <Control />
        <Pricing />
        <Stories />
        <StatsBand />
        <Wave bottom={light} top="var(--n-deep)" />
        <PeopleBack />
        <UnderTheHood />
        <NewsletterSignup />
        <FinalCta />
      </main>
      <Wave bottom={light} top="var(--n-ink)" />
      <Footer />
      <CookieBar />
      <SupportChat apiOrigin={apiOrigin} />
    </>
  )
}
