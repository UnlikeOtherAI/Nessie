import { exampleFinding, SIGNER } from '../../src/components/features/deep-test/example/example-data'
import type { Confidence, Coverage, FindingDetail, Review, ReviewProject, Severity } from '../../src/lib/deep-test-model'

/** Northwind Labs' web shop, a made-up ordinary project with a reviewed architecture: enough findings to sort. */
const finished: Review = {
  branch: 'main', commit: '7d20c4e', finishedAt: '2026-12-17T05:32:00.000Z', findings: 38, id: 'architecture-2', jobId: 'job-web-2',
  parts: [{ done: 412, kind: 'architecture', state: 'finished', total: 412 }], scopeKind: 'full',
  startedAt: '2026-12-16T18:04:00.000Z', state: 'finished', tracks: ['architecture'],
}
export const architectureReviews: Review[] = [
  finished,
  { ...finished, commit: '1f88ab0', finishedAt: '2026-12-03T23:10:00.000Z', findings: 41, id: 'architecture-1', jobId: 'job-web-1',
    startedAt: '2026-12-03T14:20:00.000Z' },
]
export const runningArchitectureReview: Review = {
  ...finished, commit: 'c03e9b1', findings: 6, finishedAt: null, id: 'architecture-3', jobId: 'job-web-3',
  parts: [{ completion: 0.37, done: 152, kind: 'architecture', state: 'running', total: 412 }],
  startedAt: '2026-12-18T08:15:00.000Z', state: 'running',
}
export const website: ReviewProject = {
  canEdit: true, defaultTracks: ['architecture'], id: 'website', name: 'Website relaunch',
  open: { critical: 0, high: 9, low: 8, medium: 21 },
  repository: { branch: 'main', hasToken: true, host: 'github', label: 'https://github.com/northwind/web-shop' },
  review: finished, security: false,
}

const RULES = {
  boundaries: 'Each boundary hides a real decision and dependencies point toward policy',
  contracts: 'Interface contracts state outcomes, retries and compatibility beyond their schema',
  delivery: 'Delivery pins inputs, validates merges, recovers cleanly',
  failure: 'A distributed call that ends in uncertainty has an owner, a retry budget and a recovery path',
  frontend: 'Frontend and desktop state, async results, offline work owned',
  state: 'State transitions are explicit and invalid combinations are hard to represent',
  storage: 'Storage enforces each invariant under concurrency and changes schema safely',
} as const

type Row = [Severity, Confidence, keyof typeof RULES, string, string]
const ROWS: Row[] = [
  ['high', 'confirmed', 'failure', 'services/checkout/pay.ts:118', 'A payment that times out is retried without a key, so the card can be charged twice'],
  ['high', 'confirmed', 'storage', 'services/stock/reserve.ts:64', 'Two shoppers can reserve the last item, because stock is read and written in separate steps'],
  ['high', 'confirmed', 'storage', 'services/orders/number.ts:22', 'Order numbers are counted in memory and repeat when a second server starts'],
  ['high', 'likely', 'failure', 'services/orders/confirm.ts:91', 'A confirmed order is lost when the message queue is down for longer than a minute'],
  ['high', 'confirmed', 'state', 'services/orders/status.ts:37', 'An order can be cancelled and shipped at once: two columns each hold half of its state'],
  ['high', 'likely', 'contracts', 'services/partners/webhook.ts:55', 'Partner webhooks change shape without a version, so older shops read the wrong total'],
  ['high', 'confirmed', 'failure', 'services/checkout/voucher.ts:40', 'A voucher is marked as used before the payment succeeds and is never given back'],
  ['high', 'unchecked', 'storage', 'services/customers/merge.ts:128', 'Merging two customers moves their orders in several transactions that can stop half way'],
  ['high', 'confirmed', 'boundaries', 'packages/pricing/index.ts:12', 'Pricing imports the web framework, so the nightly recalculation cannot run without it'],
  ['medium', 'confirmed', 'boundaries', 'services/orders/totals.ts:80', 'Order totals are worked out in three places that round differently'],
  ['medium', 'confirmed', 'boundaries', 'packages/ui/product-card.tsx:9', 'The product card reads the database client directly'],
  ['medium', 'confirmed', 'frontend', 'apps/shop/basket/store.ts:51', 'The basket is kept both in the address and in the browser, and they drift apart'],
  ['medium', 'likely', 'frontend', 'apps/shop/search/results.tsx:73', 'A slow search answer replaces the results of a newer one'],
  ['medium', 'confirmed', 'frontend', 'apps/shop/checkout/address.tsx:112', 'Leaving the address step loses what was typed'],
  ['medium', 'confirmed', 'contracts', 'services/partners/export.ts:33', 'The export answers 200 with an empty file when it fails'],
  ['medium', 'confirmed', 'contracts', 'services/api/errors.ts:18', 'Callers tell errors apart by their English text'],
  ['medium', 'likely', 'contracts', 'services/api/paging.ts:26', 'Lists are paged by position, so rows are skipped while new ones arrive'],
  ['medium', 'confirmed', 'delivery', '.github/workflows/release.yml:44', 'A release installs dependencies without the lockfile'],
  ['medium', 'confirmed', 'delivery', 'infra/deploy.sh:61', 'A failed deployment leaves the new schema with the old code'],
  ['medium', 'likely', 'delivery', 'infra/migrations/run.ts:15', 'Database changes run on every server at once'],
  ['medium', 'confirmed', 'state', 'services/returns/flow.ts:29', 'A return can go back from Refunded to Requested'],
  ['medium', 'confirmed', 'state', 'apps/admin/products/edit.tsx:140', 'A product can be published without a price'],
  ['medium', 'confirmed', 'storage', 'services/customers/email.ts:19', 'Two accounts can share one email address that differs only in capitals'],
  ['medium', 'likely', 'storage', 'services/stock/history.ts:47', 'Stock history is trimmed by a job nobody owns'],
  ['medium', 'confirmed', 'failure', 'services/mail/send.ts:70', 'Mail is retried for ever when an address does not exist'],
  ['medium', 'confirmed', 'failure', 'services/search/index.ts:101', 'The search index is rebuilt from nothing after any error'],
  ['medium', 'unchecked', 'failure', 'services/delivery/quote.ts:58', 'Delivery quotes wait thirty seconds for a carrier that is down'],
  ['medium', 'confirmed', 'boundaries', 'services/stock/index.ts:7', 'Stock and orders import each other'],
  ['medium', 'confirmed', 'boundaries', 'packages/shared/utils.ts:1', 'One shared file holds 41 unrelated functions that 63 modules import'],
  ['medium', 'confirmed', 'contracts', 'packages/events/order.ts:12', 'Order events carry the whole customer record'],
  ['low', 'confirmed', 'boundaries', 'apps/admin/reports/chart.tsx:21', 'The chart formats money on its own'],
  ['low', 'confirmed', 'frontend', 'apps/shop/home/banner.tsx:16', 'The banner keeps a timer running after the page is left'],
  ['low', 'confirmed', 'frontend', 'apps/shop/account/tabs.tsx:30', 'The open tab is forgotten when the page is reloaded'],
  ['low', 'likely', 'delivery', 'infra/images/shop.Dockerfile:3', 'The base image is not pinned to a version'],
  ['low', 'confirmed', 'contracts', 'services/api/dates.ts:8', 'Dates are sent in two formats'],
  ['low', 'confirmed', 'state', 'services/returns/reasons.ts:5', 'Return reasons are free text in one place and a list in another'],
  ['low', 'confirmed', 'storage', 'services/orders/notes.ts:44', 'Order notes have no limit on their length'],
  ['low', 'confirmed', 'boundaries', 'apps/shop/layout.tsx:88', 'The page layout knows about three campaigns that are over'],
]

const FOUND = '2026-12-17T01:20:00.000Z'
const lines = [
  'const charge = async (order: Order, card: CardToken) => {',
  '  for (let attempt = 0; attempt < 3; attempt += 1) {',
  '    const result = await gateway.charge({ amount: order.total, card })',
  '    if (result.ok) return result',
  '  }',
  '  throw new PaymentError(order.id)',
  '}',
]

export const architectureFindings: FindingDetail[] = ROWS.map(([severity, confidence, rule, where, title], index) => {
  const [path = '', line = '1'] = where.split(':')
  const finding = exampleFinding({
    checklist: [
      { passed: null, text: 'A second request with the same key does not charge the card again.' },
      { passed: null, text: 'A timeout leaves the order waiting for an answer, not failed.' },
    ],
    confidence,
    evidence: [{
      highlight: [Number(line), Number(line) + 2], lines, path, startLine: Number(line) - 1, verified: true,
    }],
    fix: ['Send the order’s own number as the request key, so the payment provider recognises a retry and answers with the first charge.'],
    fixBy: '2027-01-16T00:00:00.000Z',
    found: ['The loop sends the same charge up to three times. After a timeout nobody knows whether the first one went through, and nothing in the request says that the next one is the same payment.'],
    foundAt: FOUND, id: `architecture-${index + 1}`,
    impact: ['A shopper on a slow connection can be charged twice or three times for one order. Support has to find and refund each case by hand.'],
    path: [], rule: { key: rule, title: RULES[rule] },
    scoring: { exploitability: 1, exposure: 3, impact: 4 }, secondOpinion: severity === 'high'
      ? { state: 'agreed', text: 'It followed the call to the payment provider and found no key in the request.' } : { state: 'none' },
    severity, statement: title.endsWith('.') ? title : `${title}.`, ticket: null, title, track: 'architecture', where,
  })
  if (index === 2 || index === 4) {
    return { ...finding, decision: 'ticket', ticket: { id: `task-${index}`, key: `WEB-${30 + index}`, progress: index === 2 ? 'doing' : 'todo' } }
  }
  return index === 37 ? { ...finding, decision: 'ignored', ignored: { at: '2026-12-17T09:15:00.000Z', by: SIGNER.by } } : finding
})

export const architectureCoverage: Coverage = {
  files: { checked: 1184, context: 412, leftOut: 9042, total: 10638 },
  limits: [
    'It read the code at one commit. Changes made after 7d20c4e have not been reviewed.',
    'It did not run the software, so what only shows under real traffic is outside this review.',
  ],
  rules: Object.entries(RULES).map(([key, title]) => {
    const problems = ROWS.filter((row) => row[2] === key).length
    return { checked: 58, key, passed: 57 - problems, problems, title, undecided: 1 }
  }),
}
