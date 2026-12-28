import type {
  AccessPerson, Coverage, DeepTestReport, FindingDetail, Review, ReviewProject, SecurityProject, WaitingProject,
} from '../../../../lib/deep-test-model'
import type { UserRecord } from '../../../../lib/api-client'

/**
 * Northwind Labs: a made-up organisation with three security projects, drawn
 * from what DeepTest's security rules report on a real repository. One project
 * is finished, one is being reviewed and one was made minutes ago.
 */
export const ORGANISATION = 'Northwind Labs'
export const NOW = Date.parse('2026-12-18T10:00:00.000Z')

const PEOPLE = ['Alex Morgan', 'Jana Dvořáková', 'Marek Novák', 'Tom Hale', 'Petra Černá'] as const
export const USERS: UserRecord[] = PEOPLE.map((name, index) => ({
  channelIds: [],
  createdAt: '2026-01-01T00:00:00.000Z',
  displayName: name,
  email: `${name.toLowerCase().normalize('NFD').replace(/[^a-z ]/g, '').replace(/ /g, '.')}@northwind.example`,
  id: `aaaaaaaa-0000-4000-8000-00000000000${index + 1}`,
  role: 'member',
  updatedAt: '2026-01-01T00:00:00.000Z',
}))
export const VIEWER = USERS[0]!
export const SIGNER = { at: '2026-12-01T09:20:00.000Z', by: 'Jana Dvořáková', role: 'Chief Technology Officer' }
export const VIEWER_VERIFIED_AT = '2026-12-02T14:05:00.000Z'

export const accessPeople: AccessPerson[] = [
  { id: USERS[0]!.id, name: 'Alex Morgan', projects: ['Payments service', 'Checkout API', 'Mobile gateway'],
    state: 'verified', verifiedAt: VIEWER_VERIFIED_AT },
  { id: USERS[1]!.id, name: 'Jana Dvořáková', projects: ['Payments service', 'Checkout API'], state: 'verified',
    verifiedAt: '2026-12-01T09:02:00.000Z' },
  { id: USERS[2]!.id, name: 'Marek Novák', projects: ['Payments service'], state: 'verified',
    verifiedAt: '2026-12-03T11:40:00.000Z' },
  { id: USERS[4]!.id, name: 'Petra Černá', projects: ['Payments service'], state: 'checking' },
  { id: USERS[3]!.id, name: 'Tom Hale', projects: ['Checkout API'], state: 'invited' },
]

const finishedReview: Review = {
  branch: 'main', commit: '4f2a91c', finishedAt: '2026-12-16T02:47:00.000Z', findings: 7, id: 'review-3',
  parts: [{ done: 1592, kind: 'security', total: 1592 }, { done: 27, kind: 'architecture', total: 27 }],
  startedAt: '2026-12-15T08:12:00.000Z', state: 'finished',
}
export const runningReview: Review = {
  branch: 'main', commit: 'b81d03e', finishedAt: null, findings: 2, id: 'review-running', jobId: 'job-checkout',
  parts: [{ done: 1526, kind: 'security', total: 2149 }, { done: 19, kind: 'architecture', total: 27 }],
  startedAt: '2026-12-18T07:30:00.000Z', state: 'running',
}

/** A project made minutes ago: its first review started by itself and is still fetching the code. */
const preparingReview: Review = {
  branch: 'release', commit: '', finishedAt: null, findings: 0, id: 'review-gateway', parts: [],
  startedAt: '2026-12-18T09:52:00.000Z', state: 'preparing',
}

export const paymentsReviews: Review[] = [
  finishedReview,
  { branch: 'main', commit: '9c07e55', finishedAt: '2026-11-28T19:03:00.000Z', findings: 9, id: 'review-2',
    parts: [{ done: 1571, kind: 'security', total: 1571 }, { done: 27, kind: 'architecture', total: 27 }],
    startedAt: '2026-11-28T06:30:00.000Z', state: 'finished' },
  { branch: 'main', commit: '9c07e55', finishedAt: '2026-11-27T10:15:00.000Z', findings: 0, id: 'review-1',
    parts: [{ done: 212, kind: 'security', total: 1571 }, { done: 0, kind: 'architecture', total: 27 }],
    startedAt: '2026-11-27T09:41:00.000Z', state: 'stopped' },
]

const report = (id: string, format: string, status: DeepTestReport['status'], createdAt: string): DeepTestReport => ({
  completedAt: status === 'ready' ? createdAt : null, contentType: null, createdAt, digest: null, error: null, format, id,
  investigationId: 'review-3', sizeBytes: null, status, track: null,
})
export const paymentsReports: DeepTestReport[] = [
  report('report-2', 'html', 'rendering', '2026-12-18T09:58:00.000Z'),
  report('report-1', 'pdf', 'ready', '2026-12-16T08:20:00.000Z'),
]

export const projects: SecurityProject[] = [
  { id: 'payments', name: 'Payments service', open: { critical: 1, high: 2, low: 1, medium: 2 },
    repository: { branch: 'main', host: 'github', label: 'northwind/payments' }, review: finishedReview },
  { id: 'checkout', name: 'Checkout API', open: { critical: 0, high: 1, low: 0, medium: 1 },
    repository: { branch: 'main', host: 'gitlab', label: 'northwind/checkout-api' }, review: runningReview },
  { id: 'gateway', name: 'Mobile gateway', open: { critical: 0, high: 0, low: 0, medium: 0 },
    repository: { branch: 'release', host: 'git', label: 'git.northwind.example/mobile/gateway' }, review: preparingReview },
]

/** What a colleague who is not verified yet is told about the project they were added to: its name, and by whom. */
export const waitingProjects: WaitingProject[] = [
  { addedAt: '2026-12-15T13:20:00.000Z', addedBy: 'Marek Novák', id: 'payments', name: 'Payments service' },
]

export const paymentsCoverage: Coverage = {
  files: { checked: 3279, context: 1404, leftOut: 16733, total: 21416 },
  limits: [
    'It read the code at one commit. Changes made after 4f2a91c have not been reviewed.',
    'It did not run the software or send requests to it. A weakness that only shows in a running system, such as a misconfigured server, is outside this review.',
    'Ten checks are undecided: DeepTest could not tell from the code alone. They are neither findings nor passes.',
    'Dependencies were checked for how they are downloaded, not for flaws inside them.',
  ],
  rules: [
    { checked: 312, key: 'scope.access', passed: 301, problems: 3, title: 'Sensitive operations check who is asking', undecided: 8 },
    { checked: 96, key: 'config.defaults', passed: 91, problems: 3, title: 'Default settings keep documented protections on', undecided: 2 },
    { checked: 1184, key: 'lock.transport', passed: 1182, problems: 2, title: 'Locked packages are downloaded over an encrypted connection', undecided: 0 },
  ],
}

const rule = (key: string) => ({ key, title: paymentsCoverage.rules.find((item) => item.key === key)!.title })
const SCOPE_RULE = rule('scope.access')
const DEFAULTS_RULE = rule('config.defaults')
const TRANSPORT_RULE = rule('lock.transport')
const FOUND = '2026-12-15T21:30:00.000Z'

/** A finding as it was written down, without what follows from it: its folder and what was decided. */
type Written = Omit<FindingDetail, 'area' | 'decision' | 'ignored'>
export const exampleFinding = (written: Written): FindingDetail => ({
  track: 'security', ...written, area: written.where.split('/').slice(0, -1).join('/') || null,
  decision: written.ticket ? 'ticket' : 'new', ignored: null,
})

export const paymentsFindings: FindingDetail[] = ([
  {
    id: 'order-lookup', severity: 'critical', confidence: 'confirmed', ticket: { key: 'PAY-41', progress: 'doing' },
    title: 'Order lookup does not check who is asking', where: 'src/orders/routes.ts:88',
    statement: 'Anyone with a valid sign-in can read any merchant’s order, including the customer’s name, address and the last four digits of the card, by changing the number in the address.',
    found: [
      'GET /orders/:orderId loads the order by its number alone. The handler checks that the caller is signed in but never compares the order’s merchant with the caller’s.',
      'Order numbers are sequential, so a caller does not have to guess: counting up from their own order number walks through every merchant’s orders.',
    ],
    evidence: [{
      path: 'src/orders/routes.ts', startLine: 84, highlight: [88, 90], verified: true,
      lines: [
        'router.get(\'/orders/:orderId\', requireSession, async (req, res) => {',
        '  const orderId = Number(req.params.orderId)',
        '  if (!Number.isInteger(orderId)) return res.status(400).end()',
        '',
        '  const order = await db.order.findUnique({',
        '    where: { id: orderId },',
        '  })',
        '  if (!order) return res.status(404).end()',
        '  res.json(serializeOrder(order))',
        '})',
      ],
    }, {
      path: 'src/orders/serialize.ts', startLine: 12, highlight: [15, 18], verified: true,
      lines: [
        'export const serializeOrder = (order: Order) => ({',
        '  id: order.id,',
        '  total: order.total,',
        '  customerName: order.customerName,',
        '  shippingAddress: order.shippingAddress,',
        '  email: order.email,',
        '  cardLast4: order.cardLast4,',
        '})',
      ],
    }],
    path: [
      'Sign in as any merchant, for example with a free trial account.',
      'Request /orders/1041, then /orders/1042, and so on.',
      'Each answer is another merchant’s order with its customer’s name, address, email and card ending.',
    ],
    impact: [
      'Every order in the system is readable by every customer. That is personal data of people who never dealt with the caller, which makes it a reportable breach under GDPR and a breach of the card scheme rules.',
    ],
    fix: [
      'Load the order by its number and the caller’s merchant together, so another merchant’s order is simply not found. Answer 404, not 403, so the answer does not confirm that the order exists.',
    ],
    fixExample: {
      path: 'src/orders/routes.ts', startLine: 88, highlight: [89, 89], verified: false,
      lines: [
        '  const order = await db.order.findFirst({',
        '    where: { id: orderId, merchantId: req.session.merchantId },',
        '  })',
        '  if (!order) return res.status(404).end()',
      ],
    },
    checklist: [
      { passed: null, text: 'A request for another merchant’s order answers 404.' },
      { passed: null, text: 'A request for the caller’s own order still answers 200.' },
      { passed: null, text: 'No other route in src/orders loads an order by its number alone.' },
    ],
    secondOpinion: { state: 'agreed', text: 'It traced the session through requireSession and found no merchant check on this route or in the middleware before it.' },
    scoring: { exploitability: 5, exposure: 5, impact: 4 },
    rule: SCOPE_RULE, foundAt: FOUND, fixBy: '2026-12-18T02:47:00.000Z',
  },
  {
    id: 'reconciliation-report', severity: 'high', confidence: 'confirmed', ticket: { key: 'PAY-42', progress: 'todo' },
    title: 'Reconciliation report reads every merchant’s payments', where: 'src/reports/reconciliation.ts:142',
    statement: 'The monthly reconciliation export includes payments from all merchants when the caller leaves out the merchant filter.',
    found: [
      'buildReconciliation takes an optional merchantId. The export route passes it from the query string, and when it is missing the query runs with no merchant condition at all.',
    ],
    evidence: [{
      path: 'src/reports/reconciliation.ts', startLine: 138, highlight: [142, 145], verified: true,
      lines: [
        'export const buildReconciliation = async (month: string, merchantId?: string) => {',
        '  const range = monthRange(month)',
        '',
        '  const payments = await db.payment.findMany({',
        '    where: {',
        '      ...(merchantId ? { merchantId } : {}),',
        '      settledAt: { gte: range.start, lt: range.end },',
        '    },',
        '  })',
      ],
    }],
    path: [
      'Sign in as a merchant with the Finance role.',
      'Request /reports/reconciliation?month=2026-11 without a merchant in the address.',
      'The CSV that comes back lists every merchant’s settled payments for the month.',
    ],
    impact: ['One merchant can read the turnover, payment counts and payout references of all the others.'],
    fix: ['Take the merchant from the session, never from the request, and make it a required argument of buildReconciliation.'],
    checklist: [
      { passed: null, text: 'The export contains only the caller’s merchant when no filter is given.' },
      { passed: null, text: 'A merchant in the query string that is not the caller’s is ignored or refused.' },
    ],
    secondOpinion: { state: 'agreed', text: 'It confirmed that the route’s role check does not narrow the query.' },
    scoring: { exploitability: 4, exposure: 3, impact: 4 },
    rule: SCOPE_RULE, foundAt: FOUND, fixBy: '2026-12-23T02:47:00.000Z',
  },
  {
    id: 'webhook-secret', severity: 'high', confidence: 'likely', ticket: { key: 'PAY-43', progress: 'fixed' },
    title: 'Webhook signing secret falls back to a built-in default', where: 'src/config/webhooks.ts:17',
    statement: 'When WEBHOOK_SECRET is not set, outgoing webhooks are signed with a secret that is written in the source code.',
    found: [
      'The configuration reads WEBHOOK_SECRET and, if it is empty, uses the literal string in the file. Anyone who has seen the repository can then forge a webhook that the receiving merchant will accept as genuine.',
      'DeepTest could not see how production is configured, so it cannot tell whether the default is in use there.',
    ],
    evidence: [{
      path: 'src/config/webhooks.ts', startLine: 14, highlight: [17, 17], verified: true,
      lines: [
        'export const webhookConfig = {',
        '  retries: Number(process.env.WEBHOOK_RETRIES ?? 5),',
        '  timeoutMs: 8_000,',
        '  secret: process.env.WEBHOOK_SECRET || \'northwind-dev-secret\',',
        '}',
      ],
    }],
    path: [
      'Learn the default from the repository, a leaked build or a former employee.',
      'Sign a “payment succeeded” webhook with it.',
      'Send it to a merchant whose environment was deployed without WEBHOOK_SECRET; their shop marks an unpaid order as paid.',
    ],
    impact: ['Where the default is in use, merchants can be made to ship goods that were never paid for.'],
    fix: ['Remove the fallback and refuse to start when WEBHOOK_SECRET is missing.'],
    checklist: [
      { passed: true, text: 'The service refuses to start without WEBHOOK_SECRET.' },
      { passed: null, text: 'No default secret remains anywhere in src/config.' },
    ],
    secondOpinion: { from: 'critical', state: 'lowered', text: 'It could not establish from the code that any deployed environment runs without the variable.' },
    scoring: { exploitability: 3, exposure: 2, impact: 5 },
    rule: DEFAULTS_RULE, foundAt: FOUND, fixBy: '2026-12-23T02:47:00.000Z',
  },
  {
    id: 'admin-export', severity: 'medium', confidence: 'confirmed', ticket: { key: 'PAY-44', progress: 'verified' },
    title: 'Admin export accepted any signed-in user', where: 'src/admin/export.ts:61',
    statement: 'The customer export under /admin was reachable by any signed-in user of the same merchant, not only its administrators.',
    found: ['The route was registered with requireSession instead of requireAdmin. The review of 4f2a91c found the check corrected.'],
    evidence: [{
      path: 'src/admin/export.ts', startLine: 59, highlight: [61, 61], verified: true,
      lines: [
        '// Customer list as CSV, for the merchant’s own records.',
        'router.get(',
        '  \'/admin/export/customers\', requireAdmin,',
        '  exportCustomers,',
        ')',
      ],
    }],
    path: ['Sign in as a support agent of a merchant.', 'Request /admin/export/customers.', 'Receive the merchant’s full customer list.'],
    impact: ['Staff without the administrator role could take a copy of the merchant’s customer list.'],
    fix: ['Use requireAdmin on every route under /admin. Done in commit 4f2a91c.'],
    checklist: [
      { passed: true, text: 'A support agent’s request answers 403.' },
      { passed: true, text: 'Every route under /admin is registered with requireAdmin.' },
    ],
    secondOpinion: { state: 'none' },
    scoring: { exploitability: 3, exposure: 2, impact: 3 },
    rule: SCOPE_RULE, foundAt: '2026-11-28T15:10:00.000Z', fixBy: '2026-12-28T19:03:00.000Z',
  },
  {
    id: 'debug-mode', severity: 'medium', confidence: 'likely', ticket: { key: 'PAY-45', progress: 'todo' },
    title: 'Debug mode stays on unless production is set explicitly', where: 'src/config/env.ts:31',
    statement: 'Error pages show stack traces and environment values in every environment whose NODE_ENV is not exactly “production”.',
    found: ['Debug output is switched off only for the one value “production”. A staging or preview environment, or a typo in the variable, leaves it on.'],
    evidence: [{
      path: 'src/config/env.ts', startLine: 29, highlight: [31, 31], verified: true,
      lines: [
        'export const env = {',
        '  port: Number(process.env.PORT ?? 3000),',
        '  debug: process.env.NODE_ENV !== \'production\',',
        '  region: process.env.REGION ?? \'eu-central\',',
        '}',
      ],
    }],
    path: ['Find a staging address of the service.', 'Cause an error, for example with a malformed request.', 'Read the stack trace and the environment values printed with it.'],
    impact: ['Internal paths, library versions and some configuration values are shown to whoever causes an error outside production.'],
    fix: ['Turn debug output on only when a variable asks for it, so that forgetting to configure an environment leaves it off.'],
    checklist: [{ passed: null, text: 'With NODE_ENV unset, an error answers with no stack trace.' }],
    secondOpinion: { state: 'none' },
    scoring: { exploitability: 3, exposure: 3, impact: 2 },
    rule: DEFAULTS_RULE, foundAt: FOUND, fixBy: '2027-01-15T02:47:00.000Z',
  },
  {
    id: 'refund-limit', severity: 'medium', confidence: 'unchecked', ticket: { key: 'PAY-46', progress: 'todo' },
    title: 'Refund request limit is switched off in the default configuration', where: 'config/default.yaml:48',
    statement: 'The documentation says refund requests are limited to ten a minute for each merchant, but the shipped default turns the limit off.',
    found: [
      'docs/operations.md describes the limit as always on. config/default.yaml sets refunds.rateLimit.enabled to false, and no other configuration file in the repository turns it on.',
      'DeepTest could not tell whether a deployment overrides the default, so somebody who knows the production configuration should look.',
    ],
    evidence: [{
      path: 'config/default.yaml', startLine: 45, highlight: [48, 48], verified: true,
      lines: ['refunds:', '  maxAmountMinor: 500000', '  rateLimit:', '    enabled: false', '    perMinute: 10'],
    }],
    path: ['Take over one merchant account.', 'Send refund requests in a loop.', 'Nothing slows them down until the balance is empty.'],
    impact: ['A stolen merchant account can be emptied faster than anyone can react.'],
    fix: ['Ship the default with the limit on, and let a deployment turn it off only by an explicit setting.'],
    checklist: [{ passed: null, text: 'The eleventh refund request in a minute answers 429 with the default configuration.' }],
    secondOpinion: { state: 'none' },
    scoring: { exploitability: 2, exposure: 3, impact: 3 },
    rule: DEFAULTS_RULE, foundAt: FOUND, fixBy: '2027-01-15T02:47:00.000Z',
  },
  {
    id: 'http-packages', severity: 'low', confidence: 'confirmed', ticket: { key: 'PAY-47', progress: 'todo' },
    title: 'Two packages are downloaded over plain HTTP', where: 'pnpm-lock.yaml:4410',
    statement: 'The lockfile pins two packages to http:// addresses, so their contents can be changed on the way to a build machine.',
    found: ['Both entries point at an internal mirror by http://. The lockfile records a checksum for one of them and none for the other.'],
    evidence: [{
      path: 'pnpm-lock.yaml', startLine: 4408, highlight: [4410, 4410], verified: true,
      lines: [
        '  /nw-money@2.4.1:',
        '    resolution:',
        '      tarball: http://mirror.northwind.example/nw-money/-/nw-money-2.4.1.tgz',
        '    dev: false',
      ],
    }],
    path: ['Sit on the network between a build machine and the mirror.', 'Replace the package as it is downloaded.', 'The build installs the replacement.'],
    impact: ['An attacker already inside the build network could put their own code into a release.'],
    fix: ['Point both entries at the mirror’s https:// address and regenerate the lockfile so that each has a checksum.'],
    checklist: [{ passed: null, text: 'No resolution in pnpm-lock.yaml starts with http://.' }],
    secondOpinion: { state: 'none' },
    scoring: { exploitability: 1, exposure: 2, impact: 4 },
    rule: TRANSPORT_RULE, foundAt: FOUND, fixBy: '2027-03-16T02:47:00.000Z',
  },
] satisfies Written[]).map(exampleFinding)

/** What the running review of Checkout API has confirmed so far. */
export const checkoutFindings: FindingDetail[] = [
  exampleFinding({ ...paymentsFindings[1]!, id: 'basket-owner', ticket: { key: 'CHK-12', progress: 'todo' },
    title: 'Basket contents are returned for any basket number', where: 'app/baskets/views.py:74' }),
  exampleFinding({ ...paymentsFindings[4]!, id: 'preview-debug', ticket: null,
    title: 'Preview deployments print configuration on error', where: 'app/settings/base.py:19' }),
]

/** A review started this moment: nothing checked yet, nothing found. */
export const startedReview = (project: SecurityProject, startedAt: string): Review => ({
  ...runningReview, branch: project.repository.branch, findings: 0, id: `review-${project.id}-${Date.parse(startedAt)}`,
  parts: runningReview.parts.map((part) => ({ ...part, done: 0 })), startedAt,
})

/** An example project as its own page takes it. */
export const exampleReviewProject = (project: SecurityProject, canEdit = false): ReviewProject =>
  ({ ...project, canEdit, repository: { ...project.repository, hasToken: true }, security: true })
