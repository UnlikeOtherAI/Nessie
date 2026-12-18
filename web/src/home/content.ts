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
import type { DemoSpec } from '../demos'
import { useCopy, type Catalogs } from '../i18n/catalog'

// Everything the homepage links to lives here; its words live in the catalogs.
// The whole site makes one argument: Nessie's agents are real employees —
// named, with their own email, working with each other — so a team can grow
// without limit while its people move to customer and creative work.
// Anything flagged `placeholder` is hidden from the public site: no metric,
// rating or customer story ships until it is real and approved.

export const signInUrl = 'https://nessie.works/login?launch=sso'
/** Where the top bar sends someone who is already signed in. */
export const accountUrl = 'https://nessie.works/settings/profile'
/** The download page: every app, for the computer the visitor is on. */
export const downloadUrl = '/download'
/** The address people write to; the Contact us page offers it beside the form. */
export const contactEmail = 'hello@nessie.works'

/** Every "get in touch" on the site opens the Contact us page, where the contact form is. */
export const contactUrl = '/contact'

/**
 * The five areas the site sells, in the order a buyer meets them, and the
 * pages each one leads with (first entry) and follows with. The header's
 * Solutions menu, the homepage's areas band and the footer all read this one
 * list, so a page is placed once.
 */
export type SolutionAreaKey = 'sales' | 'development' | 'marketing' | 'communication' | 'support'
/** A page in the Solutions menu, named by its label in `common.nav.solutions.items`. */
export type SolutionPage = { href: string; key: keyof Catalogs['common']['nav']['solutions']['items'] }
type SolutionArea = { key: SolutionAreaKey; items: readonly [SolutionPage, ...SolutionPage[]] }

export const solutionAreas: readonly SolutionArea[] = [
  {
    key: 'sales',
    items: [
      { href: '/new-business', key: 'newBusiness' },
      { href: '/sales', key: 'sales' },
      { href: '/crm', key: 'crm' },
      { href: '/team-finance', key: 'teamFinance' },
    ],
  },
  {
    key: 'development',
    items: [
      { href: '/development', key: 'development' },
      { href: '/software-factory', key: 'softwareFactory' },
      { href: '/project-management', key: 'projectManagement' },
      { href: '/local-ai', key: 'localAi' },
    ],
  },
  {
    key: 'marketing',
    items: [
      { href: '/marketing', key: 'marketing' },
      { href: '/browsers', key: 'browsers' },
    ],
  },
  {
    key: 'communication',
    items: [
      { href: '/communication', key: 'communication' },
      { href: '/agents', key: 'agents' },
    ],
  },
  {
    key: 'support',
    items: [
      { href: '/support', key: 'support' },
      { href: '/shared-documents', key: 'sharedDocuments' },
      { href: '/employees', key: 'employees' },
    ],
  },
]

/** Under the five areas in the Solutions menu: the same product, told trade by trade. */
export const solutionsMore: SolutionPage = { href: '#industries', key: 'industries' }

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
      { href: '#tour-compliance', key: 'employees' },
      { href: '#tour-gatePlan', key: 'teamwork' },
      { href: '#people', key: 'people' },
      { href: '#control', key: 'control' },
    ],
    key: 'team',
    menu: 'team',
  },
  {
    href: '/sales',
    // The five areas, each with its pages; the industry grid closes the panel.
    items: [...solutionAreas.flatMap((area) => area.items), solutionsMore],
    key: 'solutions',
    menu: 'solutions',
  },
  { href: '#pricing', key: 'pricing', menu: 'none' },
  { href: '/docs', key: 'docs', menu: 'resources' },
  { href: '/eu', key: 'why', menu: 'why' },
  { href: downloadUrl, key: 'download', menu: 'none' },
] as const

// What each section says lives in `locales/<language>/home.json`; what it
// links to and which icon it wears lives here. Each `use…Copy` joins the two
// by the same ids, so a component reads one object.

export type Card = { icon: IconDefinition; title: string; text: string; tag?: string }

// Straight after the hero: every person gets an assistant that works like
// them, and any AI employee can be called like a colleague. What is said on
// the call becomes the work in the card beside it, in the same order.
const assistantCards = [
  { icon: faClock, key: 'schedule' },
  { icon: faReply, key: 'reply' },
  { icon: faPenToSquare, key: 'draft' },
] as const

export function useAssistantCopy() {
  const copy = useCopy('home').assistant
  return {
    ...copy,
    cards: assistantCards.map(({ icon, key }) => ({ icon, ...copy.cards[key] })) satisfies Card[],
  }
}

// "Not bots. Real teammates.": each card's picture is a small replay of the
// claim (demos/), worded in the catalog. The address is data, so it stays here.
export const agentAddress = 'finn@unlikeotherai.com'

export function useAiBandCopy() {
  const { cards, text, title } = useCopy('home').aiBand
  const card = ({ text, title }: { title: string; text: string }, demo: DemoSpec) => ({ demo, text, title })
  const { agents } = cards.handoff.demo
  const { chores } = cards.repeat.demo
  const { actions } = cards.cost.demo
  return {
    cards: [
      card(cards.mail, { kind: 'mail', to: agentAddress, ...cards.mail.demo }),
      card(cards.handoff, {
        kind: 'handoff',
        agents: [agents.writes, agents.checks, agents.sends],
        chip: cards.handoff.demo.chip,
      }),
      card(cards.channel, { kind: 'channel', ...cards.channel.demo }),
      card(cards.repeat, {
        kind: 'repeat',
        when: cards.repeat.demo.when,
        chores: [chores.report, chores.roadmap],
        chip: cards.repeat.demo.chip,
      }),
      card(cards.approval, { kind: 'approval', ...cards.approval.demo }),
      card(cards.cost, {
        kind: 'cost',
        actions: [[actions.read, 0.01], [actions.draft, 0.03], [actions.update, 0.01]],
        chip: cards.cost.demo.chip,
      }),
    ],
    text,
    title,
  }
}

// The areas band, straight under the hero: the five areas, each a card that
// opens the page the area leads with and names the pages behind it. The
// card's words live in `home.suite`; a page's label is its Solutions menu one.
// The solution pages use full scenes. The homepage cards use simpler artwork.
export const areaArt = (key: SolutionAreaKey) => ({ height: 540, src: `/media/areas/${key}.webp`, width: 960 })

export const suiteBand = {
  cards: solutionAreas.map(({ items, key }) => ({
    art: { height: 480, src: `/media/areas/home/${key}.webp`, width: 960 },
    href: items[0].href,
    key,
    lead: items[0].key,
    links: items.slice(1),
  })),
}

export function useSuiteCopy() {
  const { cards, ...rest } = useCopy('home').suite
  const { areas, items } = useCopy('common').nav.solutions
  return {
    ...rest,
    cards: suiteBand.cards.map(({ art, href, key, lead, links }) => ({
      art,
      href,
      key,
      label: areas[key].label,
      lead: items[lead].label,
      links: links.map((link) => ({ href: link.href, key: link.key, label: items[link.key].label })),
      ...cards[key],
    })),
  }
}

const whatsNewItems = [
  { icon: faHashtag, key: 'invite', tag: 'feature' },
  { icon: faGlobe, key: 'browser', tag: 'feature' },
  { icon: faEnvelopeOpenText, key: 'mailDrafts', tag: 'improvement' },
  { icon: faPlug, key: 'paired', tag: 'feature' },
  { icon: faVideo, key: 'voice', tag: 'improvement' },
  { icon: faCoins, key: 'cost', tag: 'improvement' },
] as const

export function useWhatsNewCopy() {
  const { items, tags, ...rest } = useCopy('home').whatsNew
  return {
    ...rest,
    items: whatsNewItems.map(({ icon, key, tag }) => ({ icon, key, tag: tags[tag], ...items[key] })) satisfies Card[],
  }
}

// "A bigger team. Full control.": the promises the scroll tour and the
// cards above do not already make. Each has its own replay in control.tsx.
export type ControlId = 'hire' | 'scope' | 'sso' | 'host'
const controlIds: ControlId[] = ['hire', 'scope', 'sso', 'host']

export function useControlCopy() {
  const { items, ...rest } = useCopy('home').control
  return { ...rest, items: controlIds.map((id) => ({ id, ...items[id] })) }
}

// Hosted pricing, both amounts monthly. Storage is billed like object storage.
export const pricing = {
  // Text names only, no provider logos. Anthropic is deliberately not listed.
  providers: ['OpenAI Codex', 'Kimi', 'Z.ai', 'OpenRouter'],
  // Enterprise hosting is arranged with a person, not read off a guide.
  selfHostHref: `mailto:${contactEmail}`,
  siteAgentsHref: '/site-agents',
}

// Placeholder customer stories and the review-site rating are hidden by the
// stylesheet (`.n-placeholder`) until they are real and approved, so they are
// not translated.
export const stories = {
  title: 'Teams that grew with Nessie',
  cards: Array.from({ length: 4 }, (_, i) => ({
    title: `Customer story ${i + 1} — placeholder`,
    text: 'Replace with a real, approved case study.',
  })),
}

export const ratingPlaceholder = 'Review-site rating placeholder — add only a verified rating.'

// "What your people get back." in the order they are drawn: two on the left,
// the idea above the head and the clients on the right.
export type LoveId = 'time' | 'focus' | 'clients' | 'ideas'
const loveIds: LoveId[] = ['time', 'focus', 'clients', 'ideas']

export function useLoveCopy() {
  const { facts, ...rest } = useCopy('home').love
  return { ...rest, facts: loveIds.map((id) => ({ id, ...facts[id] })) }
}

export type TerminalSession = { id: 'executor' | 'api'; lines: string[] }

// "Under the hood": the commands are the ones the docs give (remote executors,
// API); the host names and IDs in the output are examples, so the terminal
// stays as typed.
export const terminalSessions: TerminalSession[] = [
  {
    id: 'executor',
    lines: [
      '$ nessie-computer status',
      ' Nessie Computer 1.1.0 — working for 2 teams',
      '  Engineering · UnlikeOtherAI  Working',
      '  Sales · Smart Gate           Working',
      '$ systemctl --user status nessie-executor@build-linux',
      ' ● nessie-executor@build-linux.service — active (running)',
    ],
  },
  {
    id: 'api',
    lines: [
      '$ curl -sS https://api.example.com/api/v1/messaging/channels -H "Authorization: Bearer $TOKEN"',
      ' {',
      '   "data": [',
      '     { "label": "engineering", "visibility": "public", "unreadCount": 3 },',
      '     { "label": "sales", "visibility": "public", "unreadCount": 1 }',
      '   ]',
      ' }',
    ],
  },
]

export const stackLinks = [
  { href: '/docs/installation', id: 'host' },
  { href: '/docs/api', id: 'api' },
  { href: '/docs/mcp', id: 'mcp' },
  { href: '/docs/executors', id: 'executors' },
  { href: '/eu', id: 'data' },
] as const

/**
 * The page the footer features under its logo, in the words of its Solutions
 * menu entry (`common.nav.solutions.items`).
 */
export const footerFeature = { href: '/new-business', key: 'newBusiness' } as const

/**
 * Footer columns; each key names its title and labels in `common.footer`.
 * Every entry is a destination that exists — a link to a page nobody has
 * written is worse than no link. A `split` column flows into two, seven rows
 * each at most, and the documentation is its categories.
 */
export const footerColumns = [
  {
    key: 'product',
    links: [
      { href: '#tour-compliance', key: 'employees' },
      { href: '#tour-gatePlan', key: 'teamwork' },
      { href: '#people', key: 'people' },
      { href: '#control', key: 'control' },
      { href: '#pricing', key: 'pricing' },
      { href: downloadUrl, key: 'download' },
    ],
  },
  {
    key: 'solutions',
    // The five areas' pages in menu order. Winning new business is not
    // repeated here: it is the footer's feature.
    links: [
      ...solutionAreas.flatMap((area) => area.items).filter((item) => item.href !== footerFeature.href),
      solutionsMore,
    ],
    split: true,
  },
  // Its links are the docs categories, read from the docs tree by the footer.
  { key: 'documentation', links: [] },
  {
    key: 'why',
    links: [
      { href: '/eu', key: 'eu' },
      { href: contactUrl, key: 'contact' },
    ],
  },
] as const

export const legalLinks = [
  { href: '/privacy', key: 'privacy' },
  { href: '/terms', key: 'terms' },
] as const
