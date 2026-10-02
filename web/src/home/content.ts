import {
  faClock,
  faCoins,
  faEnvelopeOpenText,
  faGlobe,
  faHashtag,
  faPenToSquare,
  faPlug,
  faReply,
  faVideo,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { APP_DOWNLOADS, downloadUrl } from '@nessie/sign-in-surface'
import type { DemoId } from './ai-demos'

// Everything the homepage says lives here, so copy edits never touch layout.
// The whole site makes one argument: Nessie's agents are real employees —
// named, with their own email, working with each other — so a team can grow
// without limit while its people move to customer and creative work.
// Anything flagged `placeholder` is hidden from the public site: no metric,
// rating or customer story ships until it is real and approved.

export const signInUrl = 'https://app.nessie.works/login?launch=sso'
/** Where the top bar sends someone who is already signed in. */
export const accountUrl = 'https://app.nessie.works/settings/profile'
export const docsUrl = 'https://github.com/UnlikeOtherAI/nessie'
export const androidDownloadUrl = downloadUrl(APP_DOWNLOADS.android)
export const contactUrl = 'mailto:hello@nessie.works'

/**
 * The top navigation.
 *
 * `menu` means this item opens a real dropdown, built from `pages.ts` — it is
 * not decoration. An item that only scrolls the homepage has no chevron,
 * because a chevron on a link that goes straight somewhere is a promise the
 * header does not keep.
 */
export const navItems = [
  {
    href: '#tour-compliance',
    // The parts of the argument, under the thing they are all about. As
    // separate top-level links they read as unrelated destinations and
    // crowded out the two menus beside them.
    items: [
      { href: '#tour-compliance', label: 'AI employees', summary: 'Watch them research, reply and report back.' },
      { href: '#tour-gatePlan', label: 'Teamwork', summary: 'A team of agents that works like a team.' },
      { href: '#tour-gateBuild', label: 'Your people', summary: 'Every person leads a team.' },
      { href: '#control', label: 'Control', summary: 'A bigger team. Full control.' },
    ],
    label: 'Your team',
    menu: 'team',
  },
  { href: '#pricing', label: 'Pricing', menu: 'none' },
  { href: '/docs/installation', label: 'Docs', menu: 'resources' },
  { href: '/eu', label: 'Why Nessie', menu: 'why' },
] satisfies {
  href: string
  items?: { href: string; label: string; summary: string }[]
  label: string
  menu: 'resources' | 'team' | 'why' | 'none'
}[]

export const cookieCopy = {
  text: 'We use essential cookies to run this site. With your permission we also use analytics cookies to learn which pages help people.',
  policy: 'Cookie policy',
}

export type Shot = { src: string; alt: string }

// Every picture on this page is cut out of the running product by
// `admin/e2e/marketing-shots` and re-taken with one command, so a claim and
// the screen behind it stay one decision. `web/public/screenshots/README.md`
// says which file backs which row.
const shot = (src: string, alt: string): Shot => ({ alt, src: `/screenshots/${src}.png` })

// The hero's three, painted into the 3D desktop's screen.
const briefShot = shot('hero-brief', 'A person asking an agent by name to pull a customer’s renewal details')
const handoffShot = shot('hero-handoff', 'Two agents settling a month-end discrepancy between them in one thread')
const teamShot = shot('hero-team', 'An organisation’s people, each with the agents they are responsible for')

// The pillar rows, each cut out with its own rounded, transparent edge.

export const hero = {
  title: 'Hire new AI employees. Keep your people.',
  text: 'Nessie gives you AI employees with a name, an email address and a seat in your channels. They take on the repetitive work, so your people can focus on customers and creative ideas. Nobody has to lose their job.',
}

export const heroTabs = [
  { label: 'Brief a teammate', shot: briefShot },
  { label: 'It gets it done', shot: handoffShot },
  { label: 'The whole team sees it', shot: teamShot },
]

// Straight after the hero: every person gets an assistant that works like
// them, and any AI employee can be called like a colleague.
export const assistant = {
  kicker: 'Your personal assistant',
  title: 'Everyone gets an assistant that works the way they do.',
  text: 'Each person in your organisation gets their own AI assistant. It learns how you communicate, takes work off your plate, and checks with you before anything important goes out. Call it like a colleague — from the car, the train or a walk — hand out the day’s work and get ahead of your email before you arrive.',
  cards: [
    { icon: faClock, title: 'Schedules your messages', text: 'Write it now; it goes out when it should.' },
    { icon: faReply, title: 'Replies when a reply is needed', text: 'Keeps colleagues moving on the questions you would have answered anyway.' },
    { icon: faPenToSquare, title: 'Drafts emails in your voice', text: 'Prepares replies from your past conversations, ready for you to send.' },
  ] satisfies Card[],
  // What is said on the call, line by line; each line becomes the work in
  // the card beside it, in the same order as the cards.
  script: [
    {
      say: 'Move my nine o’clock to tomorrow and let the team know first thing.',
      chip: 'Schedule it',
      result: 'Message to #team · sends tomorrow 08:00',
    },
    {
      say: 'Tell Emma the Q3 numbers look fine.',
      chip: 'Reply to Emma',
      result: 'Replied to Emma: “The Q3 numbers look fine — go ahead.”',
    },
    {
      say: 'And draft a reply to Hannah about the demo.',
      chip: 'Draft for Hannah',
      result: '“Hi Hannah, Thursday at 10:00 works for us…”',
    },
  ],
}

export type Card = { icon: IconDefinition; title: string; text: string; tag?: string }

export const aiBand = {
  title: 'Not bots. Real teammates.',
  text: 'Every Nessie agent is a first-class member of your team. It has its own email address, joins channels and DMs, works with other agents and with your people, and answers for what it does.',
  // Each card's picture is a small replay of the claim (home/ai-demos.tsx).
  cards: [
    { demo: 'mail', title: 'Its own email address', text: 'Customers and colleagues write to it like anyone else.' },
    { demo: 'handoff', title: 'Agents work with each other', text: 'They hand off, ask questions and share results.' },
    { demo: 'channel', title: 'A seat in every channel', text: 'Mention it, message it, add it to a project.' },
    { demo: 'repeat', title: 'The repetitive work, handled', text: 'Reports, follow-ups, triage and updates — every time.' },
    { demo: 'approval', title: 'Asks before it matters', text: 'Anything consequential waits for a person’s approval.' },
    { demo: 'cost', title: 'Shows its work and its cost', text: 'Every action audited, every token accounted for.' },
  ] satisfies { demo: DemoId; title: string; text: string }[],
}

export const whatsNew = {
  title: 'What’s new in Nessie',
  link: 'See all updates',
  items: [
    { icon: faHashtag, tag: 'New feature', title: 'Invite into several teams at once', text: 'One invitation from the organisation roster.' },
    { icon: faGlobe, tag: 'New feature', title: 'Private browser access', text: 'Lend an agent a browser and take control any time.' },
    { icon: faEnvelopeOpenText, tag: 'Improvement', title: 'Mail drafts in chat', text: 'Review and approve an agent’s replies without opening your inbox.' },
    { icon: faPlug, tag: 'New feature', title: 'Paired agents', text: 'Pair an outside agent so it can work in Nessie as you.' },
    { icon: faVideo, tag: 'Improvement', title: 'Voice calls on iPhone', text: 'Call an agent from the native app.' },
    { icon: faCoins, tag: 'Improvement', title: 'Cost per project', text: 'See what each project’s agents spend.' },
  ] satisfies Card[],
}

// "A bigger team. Full control.": the promises the scroll tour and the
// cards above do not already make. Each has its own replay in control.tsx.
export type ControlId = 'hire' | 'scope' | 'sso' | 'host'

export const control = {
  kicker: 'Control',
  title: 'A bigger team. Full control.',
  text: 'However many agents you add, you decide who they are, what they can see, who can sign in and where it all runs.',
  items: [
    {
      id: 'hire',
      title: 'Hire it like a person.',
      text: 'Give it a name, a role and a person responsible for it. It joins your team in minutes, with an address of its own.',
    },
    {
      id: 'scope',
      title: 'It sees only what it should.',
      text: 'Channels, documents and apps are granted one by one. Everything else stays closed.',
    },
    {
      id: 'sso',
      title: 'Your sign-in, your people.',
      text: 'Your organisation, teams and people come from your identity provider, never a second copy.',
    },
    {
      id: 'host',
      title: 'Run it where your data should live.',
      text: 'Host Nessie on infrastructure you choose — free for your organisation’s internal use.',
    },
  ] satisfies { id: ControlId; title: string; text: string }[],
}

// Hosted pricing, both amounts monthly. Storage is billed like object storage.
export const pricing = {
  kicker: 'Pricing',
  title: 'Simple pricing that grows with your team.',
  text: 'Pay per person and for the storage you use. AI employees don’t take a seat — they run on your own AI accounts at no extra charge, or on Nessie’s models for a per-token rate.',
  plan: {
    name: 'Nessie Cloud',
    price: { amount: '€3', unit: 'per user / month' },
    // Storage is one bill for the whole team, never multiplied by users.
    storage: { amount: '€10', unit: 'per TB of storage / month for the whole team — not per user' },
    // AI employees are never billed per seat; only inference Nessie provides is billed, per token.
    usageNote: 'AI employees are not charged per seat. When they run on Nessie’s models, usage is billed per token.',
    features: [
      'Channels, threads, DMs and calls',
      'Unlimited AI employees with their own email addresses',
      'A personal assistant for everyone',
      'Approval gates, audit trail and cost ledger',
    ],
    cta: 'Get started',
  },
  selfHost: {
    title: 'Prefer to host it yourself?',
    text: 'Nessie is free to self-host for your organisation’s internal use, on infrastructure you choose.',
    cta: { href: '/docs/installation', label: 'Hosting guide' },
  },
  // Text names only, no provider logos. Anthropic is deliberately not listed.
  byo: {
    title: 'Bring your own AI accounts',
    text: 'Connect the AI accounts you already pay for — subscriptions included — and your AI employees run on them with no extra charge from Nessie. Or use Nessie’s models and pay per token.',
    providers: ['OpenAI Codex', 'Kimi', 'Z.ai', 'OpenRouter'],
    more: 'and more',
  },
}

export const stories = {
  title: 'Teams that grew with Nessie',
  cards: Array.from({ length: 4 }, (_, i) => ({
    title: `Customer story ${i + 1} — placeholder`,
    text: 'Replace with a real, approved case study.',
  })),
}

export const statsBand = {
  title: 'One person. A whole team behind them.',
  stats: [
    { value: 'Email', label: 'a real address for every agent, not a bot integration' },
    { value: '24/7', label: 'agents keep working while your people rest' },
    { value: 'Free', label: 'to self-host for your organisation’s internal use' },
  ],
}

export const love = {
  title: 'What your people get back.',
  facts: [
    { value: 'Time', label: 'back from repetitive, boring tasks' },
    { value: 'Focus', label: 'on the work only people can do' },
    { value: 'Clients', label: 'relationships that get real attention' },
    { value: 'Ideas', label: 'creative work with room to breathe' },
  ],
  ratingPlaceholder: 'Review-site rating placeholder — add only a verified rating.',
}

// "Under the hood": the commands are the ones the docs give (installation,
// remote executors, API); the host names and IDs in the output are examples.
export const underTheHood = {
  kicker: 'under-the-hood',
  title: 'Built for people who read the source first.',
  text: 'Open source, self-hostable and boring in the right places: PostgreSQL, Docker and a documented API. Run it, read it, change it.',
  sessions: [
    {
      id: 'install',
      note: 'self-host with Docker Compose',
      lines: [
        '$ git clone https://github.com/UnlikeOtherAI/nessie && cd nessie',
        '$ COMPOSE="docker compose -f infrastructure/compose/docker-compose.prod.yml"',
        '$ $COMPOSE up -d nessie-postgres',
        ' ✔ Container nessie-postgres  Started',
        '$ $COMPOSE run --rm --no-deps nessie-api pnpm --filter @nessie/api prisma:migrate:deploy',
        ' All migrations have been successfully applied.',
        '$ $COMPOSE up -d',
        ' ✔ nessie-api  ✔ nessie-worker  ✔ nessie-admin  ✔ nessie-web  Started',
      ],
    },
    {
      id: 'executor',
      note: 'give an agent a real computer',
      lines: [
        '$ nessie-executor status',
        ' EXECUTOR      TEAM            STATE    LINGER',
        ' office-mac    UnlikeOtherAI   online   on',
        ' build-linux   Smart Gate      online   on',
        '$ systemctl --user status nessie-executor@build-linux',
        ' ● nessie-executor@build-linux.service — active (running)',
      ],
    },
    {
      id: 'api',
      note: 'the same API every Nessie client uses',
      lines: [
        '$ curl -sS https://api.example.com/api/channels -H "Authorization: Bearer $TOKEN"',
        ' {',
        '   "data": [',
        '     { "label": "engineering", "visibility": "public", "unreadCount": 3 },',
        '     { "label": "sales", "visibility": "public", "unreadCount": 1 }',
        '   ]',
        ' }',
      ],
    },
  ],
  spec: [
    { key: 'source', value: 'Open source on GitHub', detail: 'UnlikeOtherAI/nessie', href: docsUrl },
    { key: 'host', value: 'Docker Compose or Terraform', detail: 'PostgreSQL 17 with pgvector', href: '/docs/installation' },
    { key: 'api', value: 'HTTP API', detail: 'Bearer tokens, the same API the apps use', href: '/docs/api' },
    { key: 'mcp', value: 'MCP connectors', detail: 'Pair Claude Code or Codex to work as you', href: '/docs/mcp' },
    { key: 'executors', value: 'Remote executors', detail: 'macOS, Linux and Windows machines', href: '/docs/executors' },
    { key: 'data', value: 'EU made', detail: 'Your infrastructure, your data', href: '/eu' },
  ],
}

export const finalCta = { title: 'Your team is about to get a lot bigger.' }

/**
 * Footer columns. Every entry is a destination that exists — a link to a page
 * nobody has written is worse than no link, and the columns shrank to what is
 * real rather than keeping four tidy rows of `#top`.
 */
export const footerColumns = [
  {
    links: [
      { href: '#tour-compliance', label: 'AI employees' },
      { href: '#tour-gatePlan', label: 'Teamwork' },
      { href: '#tour-gateBuild', label: 'Your people' },
      { href: '#control', label: 'Control' },
      { href: '#pricing', label: 'Pricing' },
      { href: androidDownloadUrl, label: 'Android app' },
    ],
    title: 'Product',
  },
  {
    links: [
      { href: '/docs/installation', label: 'Installation' },
      { href: '/docs/api', label: 'API' },
      { href: '/docs/mcp', label: 'MCP' },
      { href: '/docs/executors', label: 'Remote executors' },
    ],
    title: 'Documentation',
  },
  {
    links: [
      { href: '/eu', label: 'EU made and data residency' },
      { href: docsUrl, label: 'Source code' },
      { href: `${docsUrl}/blob/main/LICENSE`, label: 'Licence' },
      { href: contactUrl, label: 'Contact' },
    ],
    title: 'Why Nessie',
  },
] satisfies { links: { href: string; label: string }[]; title: string }[]

export const legalLinks = [
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
]

// Case colours for the 3D desktop: `front` tints the chin and stand, `back`
// the rear shell. The choice is remembered in a cookie (colour-cookie.ts).
export type DeviceColour = { id: string; name: string; front: string; back: string }

export const deviceColours: DeviceColour[] = [
  { id: 'green', name: 'Green', front: '#bfe6cf', back: '#8fcdaa' },
  { id: 'yellow', name: 'Yellow', front: '#f6e3a1', back: '#eccb62' },
  { id: 'orange', name: 'Orange', front: '#f8c7a6', back: '#ee9f73' },
  { id: 'pink', name: 'Pink', front: '#f6c7d0', back: '#e8a0b0' },
  { id: 'purple', name: 'Purple', front: '#cfc8f0', back: '#a99fdc' },
  { id: 'blue', name: 'Blue', front: '#b9d1fb', back: '#8fb0ea' },
  { id: 'silver', name: 'Silver', front: '#e7e8ec', back: '#c9ccd3' },
]

export const defaultDeviceColour = 'pink'

// CC BY 4.0 requires title, author, source, licence and a note of changes.
export const modelCredit = {
  title: 'iMac 2021',
  author: 'DatSketch',
  sourceUrl: 'https://sketchfab.com/3d-models/imac-2021-304cb06ffb554883a7a642b2b56754c1',
  licence: 'CC BY 4.0',
  licenceUrl: 'https://creativecommons.org/licenses/by/4.0/',
  changes: 'recoloured, manufacturer logo removed, screen image replaced',
}
