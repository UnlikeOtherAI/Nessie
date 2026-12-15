// Copy for the hero's scroll story. The scenes' own words are in `copy-en.ts`.

// As the visitor scrolls past the hero, its window turns into each of these
// in turn; the copy beside it says what the replay shows.
export const story = [
  {
    id: 'compliance',
    kicker: 'Research',
    title: 'It finds what it needs.',
    text: 'Ask whether you comply with the EU AI Act. It opens a browser, reads your website, your documents and your code, and comes back with what to fix.',
  },
  {
    id: 'sales',
    kicker: 'An inbox of its own',
    title: 'Email lands. Work starts.',
    text: 'Every agent has its own address. A lead writes to sales@unlikeotherai.com, and the sales agent researches the company, writes up the fit and drafts the reply for you to approve.',
  },
  {
    id: 'grants',
    kicker: 'Always on',
    title: 'Ask once. It keeps looking.',
    text: 'It researches grants overnight, has five applications ready by morning for you to approve, and offers to look again every two weeks — without anyone on call.',
  },
  {
    id: 'gatePlan',
    kicker: 'Handoffs',
    title: 'Handoffs without meetings.',
    text: 'One sentence from the CEO: the researcher digs in, the product manager writes the tickets into the Main Board, and the plan comes back for approval.',
  },
  {
    id: 'gateBuild',
    kicker: 'Your people',
    title: 'Every person leads a team.',
    text: 'The CTO builds the tickets one by one, the tester runs the app on a real Mac, and the release waits for one click — one role, the output of a whole department.',
  },
] as const

export type StoryId = (typeof story)[number]['id']
