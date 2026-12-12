import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { act, createElement as h } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { type FinanceDraftRecord, type FinanceDraftReceipt } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { useDraftEditor, financeDraftStorageKey } from '../src/facades/finance-drafts/useDraftEditor'
import { emptyContent, entered } from '../src/facades/finance-drafts/model'
import { makeMe } from '../e2e/live-entitlements/data'
export const id = '44444444-4444-4444-8444-444444444444'
export const key = '55555555-5555-4555-8555-555555555555'
export const mountDraftEditor = async () => {
  const me = makeMe('member'); me.user.superAdmin = true
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/finance/live/drafts/' + id })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [name, value] of Object.entries({ window: dom.window, document: dom.window.document,
    HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value })
  }
  let visible = 'visible'
  Object.defineProperty(dom.window.document, 'visibilityState', { configurable: true, get: () => visible })
  const intervals = new Set<() => void>()
  dom.window.setInterval = ((callback: () => void) => {
    intervals.add(callback); return intervals.size
  }) as typeof dom.window.setInterval
  dom.window.clearInterval = () => undefined
  activateTeamContent({ apiOrigin: 'http://localhost', userId: me.user.id,
    organizationId: me.context.organizationId, teamId: me.context.teamId! })
  const reference = { provider: 'deepcrm' as const, organizationId: me.context.organizationId,
    teamId: me.context.teamId!, authorityBindingId: key, nativeObjectId: 'company', nativeRecordId: 'client-a' }
  const receipt = (operationKey = key, revision = 1): FinanceDraftReceipt => ({ operationId: operationKey,
    key: operationKey, contractVersion: 1, inputHash: 'a'.repeat(64), draftId: id, revision,
    action: revision === 1 ? 'create' : 'save', outcome: 'committed', committedAt: '2026-11-08T00:00:00Z',
    actor: { type: 'user', id: me.user.id, subject: null }, eventSequence: String(revision) })
  const content = emptyContent({ role: 'business', reference, commercial: { legalName: entered('Retained debtor') } })
  let row: FinanceDraftRecord = { id, organizationId: me.context.organizationId,
    teamId: me.context.teamId!, revision: 1,
    createdAt: '2026-11-08T00:00:00Z', savedAt: '2026-11-08T00:00:00Z', deletedAt: null, content,
    preview: null, validation: { issueReadiness: 'unavailable', obligation: false,
      reasons: ['jurisdiction_rules_unavailable', 'currency_missing', 'lines_missing'] },
    referenceObservations: [{ reference, role: 'business', authorityVersion: '1', schemaVersion: '1',
      recordVersion: '1', observedAt: '2026-11-08T00:00:00Z' }], lastSavedReceipt: receipt() }
  const receipts = new Map<string, FinanceDraftReceipt>()
  const writes: unknown[] = []; const reads: string[] = []
  let actions = { create: true, edit: true, revoke: true }; let view = true; let lost = false; let keyClash = false
  let delayed: Promise<void> | null = null; let release: () => void = () => undefined
  const get = async (path: string) => {
    reads.push(path)
    if (!view) throw new ApiClientError('Denied', 'FINANCE_DRAFT_FORBIDDEN', 403)
    if (path.endsWith('/capabilities')) return { contractVersion: 1,
      organizationId: me.context.organizationId, teamId: me.context.teamId, actions: { ...actions } }
    if (path.includes('/receipts/')) return { receipt: receipts.get(path.split('/').at(-1)!) ?? null }
    assert.equal(path, '/api/v1/finance/drafts/' + id, 'Unknown hook fixture read')
    const snapshot = structuredClone(row); if (delayed) await delayed
    if (snapshot.deletedAt) throw new ApiClientError('Gone', 'FINANCE_DRAFT_GONE', 410)
    return snapshot
  }
  const api = { get, put: async (_path: string, body: {
    key: string; expectedRevision: number; content: typeof content
  }) => {
    const local = dom.window.localStorage.getItem(financeDraftStorageKey(id)!)
    assert.ok(local && JSON.parse(local).attempt.body.key === body.key, 'exact attempt must be durable before dispatch')
    writes.push(structuredClone(body))
    if (keyClash) throw new ApiClientError('Key conflict', 'FINANCE_DRAFT_KEY_CONFLICT', 409)
    if (!actions.edit) throw new ApiClientError('Denied', 'FINANCE_DRAFT_FORBIDDEN', 403)
    if (row.deletedAt) throw new ApiClientError('Gone', 'FINANCE_DRAFT_GONE', 410)
    if (row.revision !== body.expectedRevision) throw new ApiClientError('Conflict', 'FINANCE_DRAFT_REVISION_CONFLICT', 409)
    row = { ...row, revision: row.revision + 1, content: structuredClone(body.content) }
    const result = receipt(body.key, row.revision); row.lastSavedReceipt = result; receipts.set(body.key, result)
    if (lost) { lost = false; throw new Error('lost response') }
    return { receipt: result, replayed: false }
  } } as unknown as ApiClient
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const root = createRoot(dom.window.document.getElementById('root')!)
  let editor: ReturnType<typeof useDraftEditor>
  const Probe = () => { editor = useDraftEditor(id); return null }
  const render = async (session = me) => act(async () => root.render(h(QueryClientProvider, { client },
    h(AuthSessionContext.Provider, { value: { me: session } as AuthSessionContextValue },
      h(ApiClientProvider, { client: api }, h(MemoryRouter, null, h(Probe)))))))
  const flush = async () => act(async () => { await new Promise(done => setTimeout(done, 0)) })
  const waitFor = async (condition: () => boolean) => {
    for (let n = 0; n < 80 && !condition(); n++) await flush()
    assert.ok(condition(), 'Expected draft hook state did not arrive')
  }
  await render(); await waitFor(() => Boolean(editor?.draft.draft.base))
  return { dom, me, reads, writes, receipts, render, flush, waitFor, receipt,
    get editor() { return editor! }, get row() { return row },
    setActions: (patch: Partial<typeof actions>) => { actions = { ...actions, ...patch } },
    setView: (value: boolean) => { view = value },
    keyConflict: () => { keyClash = true }, loseResponse: () => { lost = true },
    compete: () => { row = { ...row, revision: row.revision + 1,
      content: { ...row.content, terms: entered('Other tab accepted') } } },
    tombstone: () => { row = { ...row, deletedAt: '2026-11-08T01:00:00Z', revision: row.revision + 1 } },
    hold: () => { delayed = new Promise(done => { release = done }) },
    release: () => { delayed = null; release() },
    cycle: async () => act(async () => { for (const callback of intervals) callback() }),
    visibility: async (next: string) => act(async () => { visible = next;
      dom.window.document.dispatchEvent(new dom.window.Event('visibilitychange')) }),
    close: async () => {
      delayed = null; release()
      await act(async () => {
        root.unmount()
        await client.cancelQueries()
        client.clear()
        // Drain notifications already batched by Query before removing its browser globals.
        await new Promise<void>(done => setTimeout(done, 0))
      })
      retireTeamContent(); dom.window.close()
      for (const [name, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor)
        else Reflect.deleteProperty(globalThis, name)
      }
    },
  }
}
