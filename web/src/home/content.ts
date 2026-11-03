import {
  faAddressBook,
  faEnvelope,
  faClock,
  faCoins,
  faComments,
  faHandshake,
  faEnvelopeOpenText,
  faGlobe,
  faHashtag,
  faMagnifyingGlass,
  faPaperPlane,
  faPenToSquare,
  faPhone,
  faPlug,
  faPuzzlePiece,
  faReply,
  faVideo,
  type IconDefinition,
} from '@fortawesome/free-solid-svg-icons'
import { APP_DOWNLOADS, downloadUrl } from '@nessie/sign-in-surface'
import type { DemoSpec } from '../demos'

// Everything the homepage says lives here, so copy edits never touch layout.
// The whole site makes one argument: Nessie's agents are real employees —
// named, with their own email, working with each other — so a team can grow
// without limit while its people move to customer and creative work.
// Anything flagged `placeholder` is hidden from the public site: no metric,
// rating or customer story ships until it is real and approved.

export const signInUrl = 'https://nessie.works/login?launch=sso'
/** Where the top bar sends someone who is already signed in. */
export const accountUrl = 'https://nessie.works/settings/profile'
export const androidDownloadUrl = downloadUrl(APP_DOWNLOADS.android)
/** The address people write to; the Contact us page offers it beside the form. */
export const contactEmail = 'hello@nessie.works'

/** Every "get in touch" on the site opens the Contact us page, where the contact form is. */
export const contactUrl = '/contact'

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
      { href: '#people', label: 'Your people', summary: 'More time for customers, focus and creative work.' },
      { href: '#control', label: 'Control', summary: 'A bigger team. Full control.' },
    ],
    label: 'Your team',
    menu: 'team',
  },
  {
    href: '/sales',
    // The business suite: three product pages and the industry grid.
    items: [
      { href: '/sales', label: 'Sales department', summary: 'Lead lists, first contact and follow-ups by agents; warm leads to your people.' },
      { href: '/crm', label: 'CRM and customer channels', summary: 'Phone numbers, WhatsApp, text, shared mailboxes, newsletters, social.' },
      { href: '/employees', label: 'Digital employees', summary: 'One snippet puts an agent inside the software you already use.' },
      { href: '/browsers', label: 'Agents with browsers', summary: 'Sign an account in once; agents work in any website, connector or not.' },
      { href: '#industries', label: 'Industries', summary: 'Escape rooms, restaurants, architects, builders, breweries and more.' },
    ],
    label: 'Solutions',
    menu: 'solutions',
  },
  { href: '#pricing', label: 'Pricing', menu: 'none' },
  { href: '/docs/installation', label: 'Docs', menu: 'resources' },
  { href: '/eu', label: 'Why Nessie', menu: 'why' },
] satisfies {
  href: string
  items?: { href: string; label: string; summary: string }[]
  label: string
  menu: 'resources' | 'solutions' | 'team' | 'why' | 'none'
}[]

export const cookieCopy = {
  text: 'We use essential cookies to run this site. With your permission we also use analytics cookies to learn which pages help people.',
  policy: 'Cookie policy',
}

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
  // Each card's picture is a small replay of the claim (demos/), worded here.
  cards: [
    {
      demo: {
        kind: 'mail',
        to: 'finn@unlikeotherai.com',
        from: 'Hannah Becker',
        ask: 'Can we move Friday’s delivery to 10:00?',
        working: 'Finn is checking order #4821…',
        checked: 'Checked the order and the free slots',
        agent: 'Finn',
        subject: 'Friday’s delivery',
        reply: 'Done — it arrives Friday at 10:00.',
        chip: 'Answered in 2 minutes',
      },
      title: 'Its own email address',
      text: 'Customers and colleagues write to it like anyone else.',
    },
    {
      demo: { kind: 'handoff', agents: ['Writes', 'Checks', 'Sends'], chip: 'Drafted, checked and sent · one thread' },
      title: 'Agents work with each other',
      text: 'They hand off, ask questions and share results.',
    },
    {
      demo: {
        kind: 'channel',
        channel: 'support',
        members: '6 people · 1 agent',
        person: 'Tomas Novak',
        agent: 'Triage',
        ask: 'can you take #4821?',
        reply: 'On it. Refund is ready for approval.',
        chip: 'Picked up in 40 seconds',
      },
      title: 'A seat in every channel',
      text: 'Mention it, message it, add it to a project.',
    },
    {
      demo: {
        kind: 'repeat',
        when: 'Every Monday · 08:00',
        chores: ['Weekly report to #leadership', 'Chase unpaid invoices', 'Update the roadmap doc'],
        chip: 'Done for week 38 · next run in 7 days',
      },
      title: 'The repetitive work, handled',
      text: 'Reports, follow-ups, triage and updates — every time.',
    },
    {
      demo: { kind: 'approval', ask: 'Refund €39.00 to order #4821', chip: 'Approved by Alena · refund sent' },
      title: 'Asks before it matters',
      text: 'Anything consequential waits for a person’s approval.',
    },
    {
      demo: {
        kind: 'cost',
        actions: [['Read 3 emails', 0.01], ['Drafted a reply', 0.03], ['Updated the CRM', 0.01]],
        chip: 'Every action audited · every token counted',
      },
      title: 'Shows its work and its cost',
      text: 'Every action audited, every token accounted for.',
    },
  ] satisfies { demo: DemoSpec; title: string; text: string }[],
}

// "One place for the whole business": each card opens the page that explains
// that part of the suite. The industry pages point at the same pages.
export const suiteBand = {
  kicker: 'The business suite',
  title: 'One place for the whole business.',
  text: 'Sales, customers, campaigns, support and the software you already run — handled by agents that sit in your channels and ask before anything matters.',
  cards: [
    {
      icon: faHandshake,
      title: 'Sales department',
      text: 'Lead lists from research, first contact by text or email, follow-ups that never slip. Your salespeople take the warm ones.',
      cta: 'How the legwork works',
      href: '/sales',
    },
    {
      icon: faAddressBook,
      title: 'CRM and customer channels',
      text: 'People and businesses on one record, shared by your team and your agents, with every conversation on it.',
      cta: 'See the CRM',
      href: '/crm',
    },
    {
      icon: faPhone,
      title: 'Phone numbers, WhatsApp and text',
      text: 'An agent with a number of its own answers calls, takes bookings and tells your regulars what is in stock.',
      cta: 'Numbers and channels',
      href: '/crm#phone',
    },
    {
      icon: faPaperPlane,
      title: 'Newsletters and campaigns',
      text: 'Written once, read by each subscriber in their language, sent by a person, followed up by an agent.',
      cta: 'Campaigns',
      href: '/crm#newsletter',
    },
    {
      icon: faEnvelope,
      title: 'Shared mailboxes',
      text: 'sales@, support@ and bookings@ connected, each with the agent responsible for it and a person who decides.',
      cta: 'Mailboxes',
      href: '/crm#mailboxes',
    },
    {
      icon: faComments,
      title: 'Customer support',
      text: 'Answers from your own documents, in your customer’s language, with a person a tap away.',
      cta: 'Support',
      href: '/crm#support',
    },
    {
      icon: faGlobe,
      title: 'Agents with browsers',
      text: 'Sign an account in once and agents work in your booking system, supplier portal or social accounts like anyone else.',
      cta: 'How browsers work',
      href: '/browsers',
    },
    {
      icon: faMagnifyingGlass,
      title: 'Research',
      text: 'Ask for every council in the country, or every pub in a region: the agent finds them, maps them and keeps watching.',
      cta: 'Research',
      href: '/sales#research',
    },
    {
      icon: faPuzzlePiece,
      title: 'Digital employees',
      text: 'One snippet puts an agent inside your existing web application or admin panel, working beside your people.',
      cta: 'Inside your software',
      href: '/employees',
    },
  ] satisfies { icon: IconDefinition; title: string; text: string; cta: string; href: string }[],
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
  text: 'Pay per person and for the storage you use. AI employees don’t take a seat — they can use your own AI accounts or Nessie credits.',
  plan: {
    name: 'Nessie Cloud',
    price: { amount: '€3', unit: 'per user / month' },
    // Storage is one bill for the whole team, never multiplied by users.
    storage: { amount: '€10', unit: 'per TB of storage / month for the whole team — not per user' },
    // AI employees are never billed per seat; only inference Nessie provides is billed, per token.
    usageNote: 'AI employees are not charged per seat. When they use Nessie’s models, they spend credits based on usage.',
    features: [
      'Channels, threads, DMs and calls',
      'Unlimited AI employees with their own email addresses',
      'A personal assistant for everyone',
      'Approval gates, audit trail and cost ledger',
    ],
    cta: 'Request an invitation',
  },
  selfHost: {
    title: 'Prefer to host it yourself?',
    text: 'Run Nessie for your organisation’s internal use, on infrastructure you choose.',
    cta: { href: '/docs/installation', label: 'Hosting guide' },
  },
  // Text names only, no provider logos. Anthropic is deliberately not listed.
  byo: {
    title: 'Bring your own AI accounts',
    text: 'Use your own AI subscription for supported models, or pay with Nessie credits. Tools such as web research can still use credits with your own AI plan.',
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
    { value: 'Your choice', label: 'of infrastructure for your organisation’s internal use' },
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

// "Under the hood": the commands are the ones the docs give (remote executors,
// API); the host names and IDs in the output are examples.
export const underTheHood = {
  kicker: 'under-the-hood',
  title: 'Built to connect with your infrastructure.',
  text: 'PostgreSQL, Docker and a documented API. Connect your tools, run agents on your computers and choose where your data lives.',
  sessions: [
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
      { href: '#people', label: 'Your people' },
      { href: '#control', label: 'Control' },
      { href: '#pricing', label: 'Pricing' },
      { href: androidDownloadUrl, label: 'Android app' },
    ],
    title: 'Product',
  },
  {
    links: [
      { href: '/sales', label: 'Sales department' },
      { href: '/crm', label: 'CRM and customer channels' },
      { href: '/employees', label: 'Digital employees' },
      { href: '/browsers', label: 'Agents with browsers' },
      { href: '#industries', label: 'Industries' },
    ],
    title: 'Solutions',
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
      { href: contactUrl, label: 'Contact' },
    ],
    title: 'Why Nessie',
  },
] satisfies { links: { href: string; label: string }[]; title: string }[]

export const legalLinks = [
  { href: '/privacy', label: 'Privacy' },
  { href: '/terms', label: 'Terms' },
]
