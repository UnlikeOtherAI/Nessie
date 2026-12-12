import assert from 'node:assert/strict'
import test from 'node:test'

import { JSDOM } from 'jsdom'
import type { CommsContactDetail, CommsContactRecordLink } from '@nessie/schemas'

import { stubResizeObserver } from './support/resize-observer-stub'

// docs/plans/2026-09-28-comms/contact-identities/merge.md §2, §4 and
// delivery.md §4 case 17: the review dialog asks about CRM records only when
// both contacts hold different records in one authority, defaults DeepCRM's
// write-through on and HubSpot's off, and posts exactly what is on screen.

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
  url: 'http://localhost:5455/comms/customers/a',
})
stubResizeObserver(dom.window as unknown as Window & typeof globalThis)

const React = await import('react')
const { act, createElement: h } = React
const { createRoot } = await import('react-dom/client')
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
const { MemoryRouter } = await import('react-router-dom')
const { I18nextProvider } = await import('react-i18next')
const { ApiClientProvider } = await import('@nessie/client-core')
const { default: i18n, initializeLocalization } = await import('../src/i18n/i18n.js')
const { commsContactKeys } = await import('../src/facades/comms-contacts/keys.js')
const { MergeReviewDialog } = await import('../src/components/features/comms/contacts/MergeReviewDialog.js')
const {
  defaultMergeRecords, defaultSurvivorId, mergeRequestBody, readReviewTarget, recordConflict,
} = await import('../src/components/features/comms/contacts/merge-review.js')

;(globalThis as typeof globalThis & { React: typeof React }).React = React
await initializeLocalization()
await i18n.changeLanguage('en-GB')

const TEAM = '00000000-0000-4000-8000-0000000000aa'
const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'

type Ready = Extract<CommsContactDetail, { status: 'ready' }>['contact']

const record = (provider: 'deepcrm' | 'hubspot', recordId: string, name: string): CommsContactRecordLink => ({
  status: 'ready', id: `00000000-0000-4000-8000-${recordId.padStart(12, '0')}`,
  key: { provider, orgId: 'org-1', teamId: TEAM, recordId },
  record: {
    key: { provider, orgId: 'org-1', teamId: TEAM, recordId },
    displayName: name, fetchedAt: '2026-09-28T09:00:00.000Z', emails: [], phones: [],
  },
  source: 'manual', linkedAt: '2026-09-20T09:00:00.000Z', linkedBy: null,
})

const contact = (
  id: string, label: string, since: string, recordLink: CommsContactRecordLink | null, revision: number,
): Ready => ({
  id, teamId: TEAM, label, seed: id, providers: ['email'], identityCount: 1, recordLink,
  channels: [{ provider: 'email', senderKey: `${id.slice(-1)}@example.test`, handle: null, endpoints: [] }],
  lifecycle: null, email: null, phone: null, openConversations: 2, hasOpenSuggestion: true,
  lastSeenAt: '2026-09-28T09:00:00.000Z', revision, canAct: true, suggestions: [], merges: [],
  identities: [{
    id: `${id.slice(0, -2)}c${id.slice(-1)}`, provider: 'email', providerScope: '', senderKey: `${id.slice(-1)}@example.test`,
    senderLabel: label, handle: null, assignment: null, endpoints: [], firstSeenAt: since,
    lastSeenAt: '2026-09-28T09:00:00.000Z',
  }],
})

const install = () => {
  const values = {
    document: dom.window.document, Element: dom.window.Element, HTMLElement: dom.window.HTMLElement,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window), IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage, MouseEvent: dom.window.MouseEvent, navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

/** Opens the dialog over two contacts and returns what Merge posted. */
const review = async (a: Ready, b: Ready, act$: (body: HTMLElement) => Promise<void>) => {
  const restore = install()
  const posted: Array<{ path: string; body: unknown }> = []
  const details = new Map<string, CommsContactDetail>([[a.id, { status: 'ready', contact: a }], [b.id, { status: 'ready', contact: b }]])
  const api = {
    get: async (path: string) => details.get(path.split('/').at(-1) ?? ''),
    post: async (path: string, body: unknown) => {
      posted.push({ path, body })
      return { mergeId: '00000000-0000-4000-8000-0000000000ee', survivorId: path.split('/').at(-2),
        crm: { state: 'not_requested', error: null, conflicts: null } }
    },
  }
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  })
  for (const [id, detail] of details) client.setQueryData(commsContactKeys.detail(id), detail)
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let merged = 0
  try {
    await act(async () => {
      root.render(h(QueryClientProvider, { client },
        h(ApiClientProvider, { client: api as never },
          h(I18nextProvider, { i18n },
            h(MemoryRouter, {}, h(MergeReviewDialog, {
              onClose: () => undefined, onMerged: () => { merged += 1 }, open: true, pair: { a: a.id, b: b.id },
            }))))))
    })
    await act$(dom.window.document.body)
    return { merged, posted, text: dom.window.document.body.textContent ?? '' }
  } finally {
    await act(async () => root.unmount())
    container.remove()
    client.clear()
    restore()
  }
}

/** A press, and the settle of whatever it started (the merge request resolves after it). */
const press = async (element: HTMLElement | null | undefined) => {
  assert.ok(element, 'something to press')
  await act(async () => {
    element.click()
    await new Promise((resolve) => setTimeout(resolve, 20))
  })
}

const button = (body: HTMLElement, label: string) => {
  const found = [...body.querySelectorAll('button')].find((item) => item.textContent?.trim() === label)
  assert.ok(found, `a ${label} button`)
  return found as HTMLButtonElement
}

const radio = (body: HTMLElement, name: string, index: number) => {
  const found = body.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${name}"]`)[index]
  assert.ok(found, `radio ${name}[${index}]`)
  return found
}

const older = '2026-01-01T09:00:00.000Z'
const newer = '2026-06-01T09:00:00.000Z'

test('with one record between them there is no CRM choice, and Merge posts none', async () => {
  const a = contact(A, 'Ada Byron', newer, record('deepcrm', '11', 'Ada Byron'), 3)
  const b = contact(B, 'Ada B.', older, null, 5)
  assert.equal(recordConflict(a, b), null)
  assert.equal(defaultSurvivorId(a, b), A, 'the linked contact is kept by default')
  const { merged, posted, text } = await review(a, b, async (body) => {
    assert.doesNotMatch(body.textContent ?? '', /CRM records/)
    await press(button(body, 'Merge'))
  })
  assert.doesNotMatch(text, /Also merge/)
  assert.equal(merged, 1)
  assert.deepEqual(posted, [{
    path: `/api/v1/comms/contacts/${A}/merge`,
    body: { mergedContactId: B, survivorRevision: 3, mergedRevision: 5 },
  }])
})

test('two DeepCRM records: the older contact is kept, its record kept, and the records merged by default', async () => {
  const a = contact(A, 'Ada Byron', newer, record('deepcrm', '11', 'Ada Byron'), 3)
  const b = contact(B, 'Ada Lovelace', older, record('deepcrm', '22', 'Ada Lovelace'), 5)
  assert.equal(recordConflict(a, b), 'deepcrm')
  assert.equal(defaultMergeRecords('deepcrm'), true)
  const { posted } = await review(a, b, async (body) => {
    assert.match(body.textContent ?? '', /CRM records/)
    const box = body.querySelector<HTMLInputElement>('input[type="checkbox"]')
    assert.ok(box?.checked, 'DeepCRM can undo its merge, so it is on')
    assert.match(box.closest('label')?.textContent ?? '', /Also merge the records in DeepCRM/)
    assert.ok(radio(body, 'merge-survivor', 1).checked, 'both linked, so the older contact is kept')
    assert.match(button(body, 'Merge').className, /admin-button-primary/)
    await press(button(body, 'Merge'))
  })
  assert.deepEqual(posted, [{
    path: `/api/v1/comms/contacts/${B}/merge`,
    body: { mergedContactId: A, survivorRevision: 5, mergedRevision: 3, crm: { keepRecordOf: 'survivor', mergeRecords: true } },
  }])
})

test('two HubSpot records: the write-through is off until ticked, then Merge is the danger action', async () => {
  const a = contact(A, 'Ada Byron', older, record('hubspot', '11', 'Ada Byron'), 3)
  const b = contact(B, 'Ada Lovelace', newer, record('hubspot', '22', 'Ada Lovelace'), 5)
  assert.equal(defaultMergeRecords('hubspot'), false)
  const unticked = await review(a, b, async (body) => {
    const box = body.querySelector<HTMLInputElement>('input[type="checkbox"]')
    assert.equal(box?.checked, false, 'HubSpot cannot undo a merge, so it is off')
    assert.match(box?.closest('label')?.textContent ?? '', /this cannot be undone/)
    await press(button(body, 'Merge'))
  })
  assert.deepEqual(unticked.posted[0]?.body,
    { mergedContactId: B, survivorRevision: 3, mergedRevision: 5, crm: { keepRecordOf: 'survivor', mergeRecords: false } })

  const ticked = await review(a, b, async (body) => {
    // Keep the other contact's record, and merge in HubSpot too.
    await press(radio(body, 'merge-record', 1))
    await press(body.querySelector<HTMLInputElement>('input[type="checkbox"]'))
    assert.match(button(body, 'Merge').className, /admin-button-danger/)
    await press(button(body, 'Merge'))
  })
  assert.deepEqual(ticked.posted[0]?.body,
    { mergedContactId: B, survivorRevision: 3, mergedRevision: 5, crm: { keepRecordOf: 'merged', mergeRecords: true } })
})

test('choosing to keep the other contact swaps the pair and keeps the record choice relative to it', async () => {
  const a = contact(A, 'Ada Byron', older, record('deepcrm', '11', 'Ada Byron'), 3)
  const b = contact(B, 'Ada Lovelace', newer, record('deepcrm', '22', 'Ada Lovelace'), 5)
  const { posted } = await review(a, b, async (body) => {
    await press(radio(body, 'merge-survivor', 1))
    await press(body.querySelector<HTMLInputElement>('input[type="checkbox"]'))
    await press(button(body, 'Merge'))
  })
  assert.deepEqual(posted, [{
    path: `/api/v1/comms/contacts/${B}/merge`,
    body: { mergedContactId: A, survivorRevision: 5, mergedRevision: 3, crm: { keepRecordOf: 'survivor', mergeRecords: false } },
  }])
})

test('the body a choice implies, and the review addresses', () => {
  assert.deepEqual(
    mergeRequestBody({ survivor: { id: A, revision: 2 }, merged: { id: B, revision: 7 }, suggestionId: 's1', crm: null }),
    { mergedContactId: B, survivorRevision: 2, mergedRevision: 7, suggestionId: 's1' },
  )
  assert.deepEqual(readReviewTarget('choose'), { kind: 'choose' })
  assert.deepEqual(readReviewTarget(`with:${B}`), { kind: 'pair', otherId: B })
  assert.deepEqual(readReviewTarget(A), { kind: 'suggestion', suggestionId: A })
  assert.equal(readReviewTarget(null), null)
  assert.equal(readReviewTarget('with:'), null)
})
