import { Assistant } from './home/assistant'
import { AiBand, WhatsNew } from './home/blocks'
import { FinalCta, Footer, StatsBand, Stories } from './home/closing'
import { Control } from './home/control'
import { CookieBar, Header } from './home/header'
import { Hero } from './home/hero'
import { PeopleBack } from './home/people-back'
import { Pricing } from './home/pricing'
import { Departments } from './home/sales'
import { UnderTheHood } from './home/under-the-hood'
import { Wave } from './home/wave'
import { SignedInTeams } from './signed-in-teams/SignedInTeams'

// Waves only ever sit on the bottom edge of a dark section; a dark section's
// top edge is straight.
const light = '#fff'

export function App() {
  return (
    <>
      <Header />
      <main>
        {/* Before the pitch, for anyone who already has somewhere to be. */}
        <SignedInTeams />
        <Hero />
        <Assistant />
        <Departments />
        <AiBand />
        <Wave bottom={light} top="var(--n-ink)" />
        <WhatsNew />
        <Control />
        <Pricing />
        <Stories />
        <StatsBand />
        <Wave bottom={light} top="var(--n-deep)" />
        <PeopleBack />
        <UnderTheHood />
        <FinalCta />
      </main>
      <Wave bottom={light} top="var(--n-ink)" />
      <Footer />
      <CookieBar />
    </>
  )
}
