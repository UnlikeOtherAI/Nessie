import type { OutboxItem, OutboxRequest } from '../../src/facades/comms/outbox-model'

/**
 * A sales agent at Rush, a local brewery, asked to find the pubs nearby and
 * prepare an introduction to each — every one written for that pub — plus a
 * smaller request for bottle shops. Every name, address and link is invented.
 * The items are the API's own shape (`OutboxItemSchema`), so the mock API can
 * answer with them as the server would.
 */
// The page's relative times read the real clock, so the invented ones count back (and forward) from it.
export const NOW = Date.now()
const ago = (minutes: number): string => new Date(NOW - minutes * 60_000).toISOString()
const ahead = (minutes: number): string => new Date(NOW + minutes * 60_000).toISOString()

/** Stable ids: the journey opens items by these. */
export const ID = {
  bell: '00000000-0000-4000-8000-0000000000b1',
  'bottle-shops': '00000000-0000-4000-8000-0000000000e2',
  'crown-and-anchor': '00000000-0000-4000-8000-0000000000c1',
  george: '00000000-0000-4000-8000-0000000000c7',
  'hop-and-bottle': '00000000-0000-4000-8000-0000000000c8',
  'old-forge': '00000000-0000-4000-8000-0000000000c2',
  plough: '00000000-0000-4000-8000-0000000000c4',
  pubs: '00000000-0000-4000-8000-0000000000e1',
  railway: '00000000-0000-4000-8000-0000000000c6',
  'red-lion': '00000000-0000-4000-8000-0000000000c3',
  ship: '00000000-0000-4000-8000-0000000000c5',
} as const
export const CONVERSATION_ID = '00000000-0000-4000-8000-0000000000d1'
export const ENDPOINT_ID = '00000000-0000-4000-8000-0000000000f1'

const AGENT = { id: '00000000-0000-4000-8000-0000000000a1', name: 'Rush Sales' }
export const REVIEWER = 'Alex Example'

export const REQUESTS: OutboxRequest[] = [
  { agentName: AGENT.name, id: ID.pubs, title: 'Pubs within ten miles' },
  { agentName: AGENT.name, id: ID['bottle-shops'], title: 'Bottle shops in town' },
]
const TITLES = new Map(REQUESTS.map((request) => [request.id, request.title]))

const DASHBOARD = {
  detail: 'Built by Rush Sales · 486 pubs, taps and guest beers', href: '/dashboards/pubs-within-ten-miles',
  id: 'dashboard', kind: 'dashboard' as const, title: 'Pub map: taps and guest beers',
}

type Draft = Omit<OutboxItem, 'agent' | 'agentMessage' | 'canChange' | 'canSend' | 'endpointId' | 'from' | 'id'
  | 'requestId' | 'requestTitle' | 'revision' | 'rewritten' | 'status'>
  & Partial<Pick<OutboxItem, 'rewritten' | 'status'>> & { id: keyof typeof ID; requestId: keyof typeof ID }

const FROM: Record<OutboxItem['channel'], string> = {
  apple_business: 'Rush Brewery', email: 'sales@rush.example', sms: '+44 7700 900100 · Rush Brewery',
}

const item = ({ id, requestId, ...draft }: Draft): OutboxItem => ({
  rewritten: false, status: 'to_review', ...draft, agent: AGENT, agentMessage: draft.message, canChange: true,
  canSend: true, endpointId: ENDPOINT_ID, from: FROM[draft.channel], id: ID[id], requestId: ID[requestId],
  requestTitle: TITLES.get(ID[requestId]) ?? '', revision: 0,
})

export const ITEMS: OutboxItem[] = [
  item({
    channel: 'email',
    evidence: [
      { detail: 'Docs › Rush sales › Pubs', href: '/documents/crown-and-anchor', id: 'notes', kind: 'document',
        title: 'The Crown & Anchor — research notes' },
      DASHBOARD,
      { detail: 'Photos of the bar, October', href: 'https://maps.example/crown-and-anchor/photos',
        id: 'photos', kind: 'link', title: 'Google Maps photos' },
      { detail: 'Check-ins since August', href: 'https://untappd.example/v/crown-and-anchor',
        id: 'checkins', kind: 'link', title: 'Untappd venue page' },
      { detail: 'In Clients', href: '/comms/customers/sarah-mills', id: 'contact', kind: 'record', title: 'Sarah Mills' },
    ],
    findings: [
      { evidenceId: 'photos', text: 'Two handpulls on the bar; one is always a guest ale.' },
      { evidenceId: 'checkins', text: 'Has poured beer from four other local breweries since August.' },
      { evidenceId: 'notes', text: 'Free house, so the landlord chooses the guest beer herself.' },
      { evidenceId: 'dashboard', text: '3.2 miles from the brewery — inside our delivery round.' },
    ],
    id: 'crown-and-anchor',
    message: {
      body: [
        'Hi Sarah,',
        '',
        "I'm Alex from Rush, the brewery on Mill Lane, about three miles up the road from you.",
        '',
        "I noticed your second handpull is always on rotation, and that you've had Fenwick and Saltmarsh on " +
          'recently — so you clearly like giving local brewers a go. We would love to be one of them.',
        '',
        'For new pubs we deliver the first firkin free, and we can bring a cask of our Pale or the Dark Mild for ' +
          'you to try before you decide. Would you have half an hour one afternoon next week?',
        '',
        'Cheers,',
        'Alex',
        'Rush Brewery',
      ].join('\n'),
      subject: 'A guest ale from just up the road',
    },
    preparedAt: ago(120),
    reason: 'A free house with a guest line that changes every few weeks, and a landlord who has already ' +
      'taken beer from small breweries near us. Close enough that we can deliver on the Thursday round.',
    recipient: { address: 'sarah@crown-anchor.example', business: 'The Crown & Anchor', name: 'Sarah Mills',
      role: 'Landlord', seed: 'crown-and-anchor' },
    requestId: 'pubs',
  }),
  item({
    channel: 'sms',
    evidence: [
      { detail: 'Docs › Rush sales › Pubs', href: '/documents/old-forge', id: 'notes', kind: 'document',
        title: 'The Old Forge — research notes' },
      { detail: 'Tap list, updated daily', href: 'https://oldforge.example/taps', id: 'taps',
        kind: 'link', title: 'The Old Forge tap list' },
      DASHBOARD,
    ],
    findings: [
      { evidenceId: 'taps', text: 'Fifteen keg lines and four cask; nothing from within twenty miles on today.' },
      { evidenceId: 'notes', text: 'Tom answers the trade number listed on their website himself.' },
    ],
    id: 'old-forge',
    message: {
      body: "Hi Tom, Alex from Rush Brewery here (Mill Lane, 6 miles from you). Saw your board's full of great " +
        "beer but nothing local on — fancy trying our Pale on one of your lines? First keg's on us for new " +
        'accounts. Happy to drop a sample round this week.',
    },
    preparedAt: ago(118),
    reason: 'A craft beer bar with nineteen lines and nothing local on them. They list a mobile for trade ' +
      'enquiries, so a short text suits them better than an email.',
    recipient: { address: '+44 7700 900412', business: 'The Old Forge', name: 'Tom Hale', role: 'Bar manager',
      seed: 'old-forge' },
    requestId: 'pubs',
  }),
  item({
    channel: 'email',
    evidence: [
      { detail: 'Docs › Rush sales › Pubs', href: '/documents/red-lion', id: 'notes', kind: 'document',
        title: 'The Red Lion — research notes' },
      { detail: 'Earlier email from the pub, March', href: '/comms/conversations/red-lion', id: 'thread',
        kind: 'conversation', title: 'Beer festival enquiry' },
      DASHBOARD,
    ],
    findings: [
      { evidenceId: 'thread', text: 'Emailed us in March asking about the beer festival — never followed up.' },
      { evidenceId: 'notes', text: 'Single cask line, rotated monthly.' },
    ],
    id: 'red-lion',
    message: {
      body: [
        'Hi Priya,',
        '',
        'You got in touch with us back in March about the beer festival — sorry we never followed that up ' +
          'properly. I wanted to put that right.',
        '',
        'We would love to see a Rush beer on your guest line. Could we bring a few for you and the team to taste ' +
          'one afternoon? No commitment, just a chat and a pint.',
        '',
        'Best,',
        'Alex',
        'Rush Brewery',
      ].join('\n'),
      subject: 'Following up from the beer festival',
    },
    preparedAt: ago(25),
    reason: 'They contacted us first in March and nobody replied. A warm lead; the apology matters more ' +
      'than the offer.',
    recipient: { address: 'priya@redlion.example', business: 'The Red Lion', name: 'Priya Shah', role: 'Owner',
      seed: 'red-lion' },
    requestId: 'pubs',
    rewritten: true,
    sentBack: { at: ago(40), by: REVIEWER, note: "Don't quote the price — invite them to a tasting instead." },
  }),
  item({
    channel: 'sms',
    evidence: [
      { detail: 'Docs › Rush sales › Pubs', href: '/documents/plough', id: 'notes', kind: 'document',
        title: 'The Plough Inn — research notes' },
      DASHBOARD,
    ],
    findings: [
      { evidenceId: 'notes', text: 'One handpump; the website lists only a mobile number for the landlord.' },
      { evidenceId: 'dashboard', text: '8.9 miles away — the edge of the delivery round.' },
    ],
    id: 'plough',
    message: {
      body: 'Hi Dave, Alex at Rush Brewery, Mill Lane. Would you give a local ale a go on your handpump? ' +
        'First firkin free for new pubs. Can I drop one over for you to try?',
    },
    preparedAt: ago(115),
    reason: 'A village pub with one cask line and only a mobile number listed. A short text is the polite way in.',
    recipient: { address: '+44 7700 900877', business: 'The Plough Inn', name: 'Dave Corbett', role: 'Landlord',
      seed: 'plough' },
    requestId: 'pubs',
    suggestedSendAt: ahead(18 * 60),
  }),
  item({
    channel: 'email',
    evidence: [
      { detail: 'Docs › Rush sales › Pubs', href: '/documents/ship', id: 'notes', kind: 'document',
        title: 'The Ship — research notes' },
      DASHBOARD,
    ],
    findings: [{ evidenceId: 'notes', text: 'Eight lines, two of them cask; changed hands in September.' }],
    id: 'ship',
    message: {
      body: 'Hi Mark,\n\nCongratulations on taking over The Ship! I am Alex from Rush Brewery...',
      subject: 'Welcome to the neighbourhood',
    },
    preparedAt: ago(110),
    reason: 'New owners since September, still settling which beers to keep.',
    recipient: { address: 'mark@theship.example', business: 'The Ship', name: 'Mark Ellis', role: 'Owner', seed: 'ship' },
    requestId: 'pubs',
    sentBack: { at: ago(12), by: REVIEWER, note: 'Mention that we can help with their relaunch night.' },
    status: 'with_agent',
  }),
  item({
    channel: 'email',
    evidence: [DASHBOARD],
    findings: [{ evidenceId: 'dashboard', text: 'Six cask lines, two rotating.' }],
    id: 'bell',
    message: { body: 'Hi Jo,\n\nAlex from Rush Brewery here…', subject: 'A local cask for The Bell' },
    preparedAt: ago(300),
    reason: 'Six cask lines and a beer club on Thursdays.',
    recipient: { address: 'jo@thebell.example', business: 'The Bell', name: 'Jo Barnes', role: 'Landlady', seed: 'bell' },
    requestId: 'pubs',
    sent: { at: ago(90), by: REVIEWER, conversationId: CONVERSATION_ID },
    status: 'sent',
  }),
  item({
    channel: 'email',
    evidence: [DASHBOARD],
    findings: [{ evidenceId: 'dashboard', text: 'Tied to a national pub company.' }],
    id: 'railway',
    message: { body: 'Hi there,\n\nAlex from Rush Brewery…', subject: 'Local beer for The Railway' },
    preparedAt: ago(300),
    reason: 'High footfall by the station, but tied — they may not be free to choose.',
    // No contact found, so the agent saved the business as the name too.
    recipient: { address: 'manager@railway.example', business: 'The Railway Tavern', name: 'The Railway Tavern',
      seed: 'railway' },
    requestId: 'pubs',
    skipped: { at: ago(80), by: REVIEWER },
    status: 'skipped',
  }),
  item({
    channel: 'email',
    evidence: [DASHBOARD],
    findings: [{ evidenceId: 'dashboard', text: 'Quiz night on Tuesdays; four cask lines.' }],
    id: 'george',
    message: { body: 'Hi Sam,\n\nAlex from Rush Brewery here — we would love to sponsor a round of your quiz…',
      subject: 'A round on us at the quiz' },
    preparedAt: ago(200),
    reason: 'Their Tuesday quiz is full every week; a sponsored round puts our beer in front of regulars.',
    recipient: { address: 'sam@thegeorge.example', business: 'The George', name: 'Sam Price', role: 'Landlord',
      seed: 'george' },
    requestId: 'pubs',
    scheduled: { at: ahead(20 * 60), by: REVIEWER },
    status: 'scheduled',
  }),
  item({
    channel: 'email',
    evidence: [
      { detail: 'Bottle shops, high street', href: '/documents/hop-and-bottle', id: 'notes', kind: 'document',
        title: 'Hop & Bottle — research notes' },
      { detail: 'DeepWater research', href: '/research/bottle-shops', id: 'report', kind: 'research',
        title: 'Independent bottle shops in town' },
    ],
    findings: [
      { evidenceId: 'report', text: 'Stocks forty local beers; runs a monthly “meet the brewer” evening.' },
    ],
    id: 'hop-and-bottle',
    message: {
      body: 'Hi Ellie,\n\nI love what you are doing with the meet-the-brewer nights. Would you have room for ' +
        'Rush on the shelf — and on a Thursday evening? We could bring the whole range.\n\nAlex\nRush Brewery',
      subject: 'Meet the brewer: Rush',
    },
    preparedAt: ago(60),
    reason: 'Their meet-the-brewer evening is the easiest way in; the shelf follows the evening.',
    recipient: { address: 'ellie@hopandbottle.example', business: 'Hop & Bottle', name: 'Ellie Ward', role: 'Owner',
      seed: 'hop-and-bottle' },
    requestId: 'bottle-shops',
  }),
]
