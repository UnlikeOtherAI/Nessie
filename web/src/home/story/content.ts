// Copy for the hero's scripted window. The people, organisation, tickets and
// figures are illustrative.

// The opening replay: asking the CTO agent for work in a new conversation.
export const ctoDemo = {
  request: 'The checkout tests are failing on main. Can you find out why, fix it and open a PR?',
  history: [
    'Run the nightly tests on the office Mac',
    'Review the Smart Gate pull requests',
    'Which tickets are left in this sprint?',
  ],
  work: [
    'Read the last 12 commits on main',
    'Ran the checkout suite \u2014 3 tests failing',
    'Fixed VAT rounding in cart/total.ts',
    'All 214 tests pass \u00b7 opened PR #128',
  ],
  reply: 'Done. Tuesday\u2019s refactor rounded VAT per line instead of per order. '
    + 'I fixed it, added a regression test and opened PR #128 for your review.',
  action: 'PR #128 \u00b7 ready for review',
  toast: 'Done \u2014 PR #128 is ready for review',
}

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
