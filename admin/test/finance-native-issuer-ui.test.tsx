import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { retireTeamContent } from '../src/lib/team-content-context'
import { mountIssuerEditor } from './finance-native-issuer-ui-fixture'
import { retainIssuerAttempt, pendingIssuerAttempts } from '../src/facades/finance-native-issuer/journal'
import { issuerAttemptHash } from '../src/facades/finance-native-issuer/attempts'
import { issuerSetup } from '../src/facades/finance-native-issuer/model'

// Component/hook rendering: local-only; parent must register only in a UI task, never ordinary test or CI.
test('first-time partial setup records once with an immutable attempt retained before effect dispatch', async () => {
  const f = await mountIssuerEditor(true)
  try {
    await act(async () => { f.editor.change('legalName', 'My legal business') })
    f.hold()
    let task: Promise<void>
    await act(async () => { task = f.editor.perform('configure') })
    await f.waitFor(() => f.writes.length === 1)
    const attempt = f.writes[0]
    assert.deepEqual(pendingIssuerAttempts(f.editor.draft.draft.scope), [attempt])
    assert.equal(attempt.action, 'issuer.configure')
    assert.equal(f.editor.draft.draft.attempt?.command.key, attempt.command.key)
    f.release(); await act(async () => task!)
    await f.waitFor(() => f.editor.state === 'saved')
    assert.equal(f.receipts.size, 1); assert.equal(f.editor.draft.draft.history.length, 1)
  } finally { await f.close() }
})
test('lost response recovers the exact original receipt after administration permission is lost', async () => {
  const f = await mountIssuerEditor()
  try {
    await act(async () => { f.editor.change('legalName', 'Recorded before response loss') })
    f.loseResponse(); await act(async () => f.editor.perform('configure'))
    const key = f.editor.draft.draft.attempt!.command.key
    assert.equal(f.receipts.size, 1)
    f.actions({ configure: false, createSeries: false }); await f.cycle()
    await f.waitFor(() => f.editor.active && !f.editor.canConfigure)
    await act(async () => f.editor.perform('check'))
    await f.waitFor(() => f.editor.state === 'saved')
    assert.equal(f.writes.length, 1)
    assert.equal(f.editor.draft.draft.history[0].receipt?.key, key)
  } finally { await f.close() }
})
test('an accepted receipt survives failed current reads and later form edits survive a held save', async () => {
  const f = await mountIssuerEditor()
  try {
    await act(async () => { f.editor.change('legalName', 'Submitted name') })
    f.hold(); let task: Promise<void>
    await act(async () => { task = f.editor.perform('configure') })
    await f.waitFor(() => f.writes.length === 1)
    await act(async () => { f.editor.change('contact', 'Later unsent contact') })
    f.failReads(true); f.release(); await act(async () => task!)
    await f.waitFor(() => Boolean(f.editor.draft.draft.receipt))
    const receipt = f.editor.draft.draft.receipt!
    assert.equal(receipt.key, f.writes[0].command.key)
    assert.equal(f.editor.draft.draft.form.contact, 'Later unsent contact')
    f.failReads(false); await act(async () => f.editor.refresh())
    await f.waitFor(() => f.editor.state === 'saved')
    assert.equal(f.editor.draft.draft.form.contact, 'Later unsent contact')
    assert.deepEqual(f.editor.draft.draft.touched, ['contact'])
    assert.equal(f.editor.draft.draft.history[0].receipt?.id, receipt.id)
  } finally { await f.close() }
})
test('stale CAS keeps original attempt until explicit outcome check then rebases only the person’s edits', async () => {
  const f = await mountIssuerEditor()
  try {
    await act(async () => { f.editor.change('contact', 'My unsent contact') })
    f.compete(); await act(async () => f.editor.perform('configure'))
    await f.waitFor(() => f.editor.conflict)
    const key = f.editor.draft.draft.attempt!.command.key
    await act(async () => f.editor.continueCurrent())
    assert.equal(f.editor.draft.draft.attempt?.command.key, key)
    await act(async () => f.editor.perform('check'))
    await act(async () => f.editor.continueCurrent())
    assert.equal(f.editor.draft.draft.attempt, null)
    assert.equal(f.editor.draft.draft.form.contact, 'My unsent contact')
    assert.equal(f.editor.draft.draft.form.legalName, 'Newer fixture legal name')
    assert.equal(f.editor.draft.draft.history[0].attempt.command.key, key)
    await act(async () => f.editor.perform('configure'))
    await f.waitFor(() => f.editor.state === 'saved')
    assert.equal(f.receipts.size, 1)
  } finally { await f.close() }
})
test('quota failure refuses effects, preserves words and permits storage recovery', async () => {
  const f = await mountIssuerEditor()
  const original = f.dom.window.Storage.prototype.setItem
  try {
    await act(async () => { f.editor.change('legalName', 'Keep these words') })
    f.dom.window.Storage.prototype.setItem = () => { throw new Error('Synthetic quota failure') }
    await act(async () => f.editor.perform('configure'))
    assert.equal(f.editor.state, 'storage'); assert.equal(f.writes.length, 0)
    assert.equal(f.editor.draft.draft.form.legalName, 'Keep these words')
    f.dom.window.Storage.prototype.setItem = original
    await act(async () => f.editor.perform('retry'))
    await f.waitFor(() => f.editor.state === 'saved')
  } finally { f.dom.window.Storage.prototype.setItem = original; await f.close() }
})
test('two competing local keys remain independently recoverable and an immutable journal key cannot change content', async () => {
  const f = await mountIssuerEditor()
  try {
    const b = f.editor.draft.draft
    const first = { action: 'issuer.configure' as const,
      command: issuerSetup(b.scope, b.base, { ...b.form, legalName: 'First tab' }, crypto.randomUUID()) }
    const second = { action: 'issuer.configure' as const,
      command: issuerSetup(b.scope, b.base, { ...b.form, legalName: 'Second tab' }, crypto.randomUUID()) }
    assert.equal(retainIssuerAttempt(first), true); assert.equal(retainIssuerAttempt(second), true)
    const changed = structuredClone(first); changed.command.configuration.business.legalName = 'Changed same key'
    assert.equal(retainIssuerAttempt(changed), false)
    assert.deepEqual(new Set(pendingIssuerAttempts(b.scope).map(row => row.command.key)),
      new Set([first.command.key, second.command.key]))
  } finally { await f.close() }
})
test('view-only never dispatches edits and view loss masks the retained form', async () => {
  const f = await mountIssuerEditor()
  try {
    f.actions({ configure: false, createSeries: false }); await f.cycle()
    await f.waitFor(() => f.editor.active && !f.editor.canConfigure)
    await act(async () => f.editor.perform('configure'))
    assert.equal(f.writes.length, 0)
    f.actions({ view: false }); await f.cycle()
    await f.waitFor(() => f.editor.active && !f.editor.canDisplay)
    assert.equal(f.editor.canCreateSeries, false)
  } finally { await f.close() }
})

test('a held response cannot publish acceptance into a retired team context', async () => {
  const f = await mountIssuerEditor()
  try {
    f.hold(); let task: Promise<void>
    await act(async () => { f.editor.change('legalName', 'Original team'); task = f.editor.perform('configure') })
    await f.waitFor(() => f.writes.length === 1)
    await act(async () => retireTeamContent())
    f.release(); await act(async () => task!)
    assert.equal(f.editor.draft.draft.receipt, null)
    assert.equal(f.editor.active, false)
    await act(async () => f.editor.refresh())
    await f.flush()
    assert.equal(f.editor.discovery.data, undefined)
    await act(async () => f.readmit())
    await f.waitFor(() => f.editor.active)
    assert.equal(f.editor.draft.draft.receipt, null)
    assert.equal(f.writes.length, 1)
  } finally { await f.close() }
})

test('explicit namespace review retains edits made while its rejection proof is held', async () => {
  const f = await mountIssuerEditor()
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  try {
    const buffer = f.editor.draft.draft
    const scope = { ...buffer.scope, issuerId: crypto.randomUUID() }
    const attempt = { action: 'issuer.configure' as const,
      command: issuerSetup(scope, null, buffer.form, crypto.randomUUID()) }
    const saved = f.editor.record.data!.issuer!
    const proof = { status: 'namespace_rejected' as const,
      original: { ledgerId: attempt.command.ledgerId, key: attempt.command.key,
        inputHash: await issuerAttemptHash(attempt) },
      canonical: { ledgerId: buffer.scope.ledgerId, issuerId: saved.configuration.reference.issuerId,
        configurationVersion: saved.configuration.reference.configurationVersion } }
    let entered = false
    f.gateway.reconcileSetup = async () => { entered = true; await held; return proof }
    assert.equal(retainIssuerAttempt(attempt), true)
    await act(async () => f.editor.draft.setDraft({ ...buffer, scope, base: null, attempt }))
    await f.waitFor(() => f.editor.canRebaseSetup)
    let task: Promise<void>
    await act(async () => { task = f.editor.continueCurrent() })
    await f.waitFor(() => entered)
    await act(async () => f.editor.change('contact', 'Edited while checking the original'))
    release(); await act(async () => task!)
    assert.equal(f.editor.draft.draft.form.contact, 'Edited while checking the original')
    assert.equal(f.editor.draft.draft.attempt, null)
    assert.equal(f.editor.draft.draft.history.at(-1)?.attempt.command.key, attempt.command.key)
    assert.equal(f.editor.draft.draft.history.at(-1)?.rejection?.original.inputHash, proof.original.inputHash)
    assert.equal(f.writes.length, 0, 'review does not submit a replacement effect')
  } finally { release(); await f.close() }
})

test('retrying an unavailable issuer restores the configured form without writing', async () => {
  const f = await mountIssuerEditor()
  try {
    f.failReads(true)
    await act(async () => { f.editor.refresh() })
    await f.waitFor(() => f.editor.record.isError)
    assert.equal(Boolean(f.editor.canDisplay), false)
    f.failReads(false)
    await act(async () => { f.editor.refresh() })
    await f.waitFor(() => Boolean(f.editor.canDisplay))
    assert.equal(f.editor.draft.draft.form.legalName, 'Fixture Harbour Ltd')
    assert.equal(f.writes.length, 0)
  } finally { await f.close() }
})
