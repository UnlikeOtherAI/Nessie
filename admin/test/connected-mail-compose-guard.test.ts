import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  emptyDraft,
  hasUnsavedMailComposeDraft,
  type MailComposeDraft,
} from '../src/components/features/connected-mail/mail-compose-draft.js'

const LOCALES = ['en-US', 'en-GB', 'cs', 'de', 'es', 'fr', 'it'] as const

const read = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const baseState = (overrides: Partial<Parameters<typeof hasUnsavedMailComposeDraft>[0]> = {}) => ({
  autosaveStatus: 'idle' as const,
  current: emptyDraft,
  existingProviderDraft: false,
  hasActiveHold: false,
  hasEditedProviderDraft: false,
  initial: emptyDraft,
  sentConfirmed: false,
  stagedFileCount: 0,
  ...overrides,
})

test('hasUnsavedMailComposeDraft tracks unsent edits and clears on save, send, hold, or reset', () => {
  assert.equal(hasUnsavedMailComposeDraft(baseState()), false)

  // Any typed recipient, subject, or body marks the composer dirty.
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: { ...emptyDraft, to: 'alex@example.com' } })), true)
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: { ...emptyDraft, cc: 'copy@example.com' } })), true)
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: { ...emptyDraft, bcc: 'blind@example.com' } })), true)
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: { ...emptyDraft, subject: 'Q4 update' } })), true)
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: { ...emptyDraft, body: 'Draft message' } })), true)
  assert.equal(hasUnsavedMailComposeDraft(baseState({ stagedFileCount: 1 })), true)
  assert.equal(
    hasUnsavedMailComposeDraft(baseState({
      current: { ...emptyDraft, attachedDocuments: [{ id: '1', spaceId: 's', title: 'Spec' }] },
    })),
    true,
  )

  // Prefilled reply baseline without edits is not dirty.
  const replyInitial: MailComposeDraft = { ...emptyDraft, subject: 'Re: Status', to: 'sender@example.com' }
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: replyInitial, initial: replyInitial })), false)
  assert.equal(
    hasUnsavedMailComposeDraft(baseState({ current: { ...replyInitial, body: 'Looks good' }, initial: replyInitial })),
    true,
  )

  // Opening an existing provider draft without editing it does not block leaving.
  const hydrated: MailComposeDraft = { ...emptyDraft, body: 'Saved in Gmail', subject: 'Hello' }
  assert.equal(
    hasUnsavedMailComposeDraft(baseState({
      current: hydrated,
      existingProviderDraft: true,
      hasEditedProviderDraft: false,
    })),
    false,
  )
  assert.equal(
    hasUnsavedMailComposeDraft(baseState({
      current: hydrated,
      existingProviderDraft: true,
      hasEditedProviderDraft: true,
    })),
    true,
  )

  // Autosaved provider drafts, sent confirmations, and active undo-send holds clear the guard.
  const dirty: MailComposeDraft = { ...emptyDraft, body: 'Unsent text', subject: 'Draft' }
  assert.equal(hasUnsavedMailComposeDraft(baseState({ autosaveStatus: 'saved', current: dirty })), false)
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: dirty, sentConfirmed: true })), false)
  assert.equal(hasUnsavedMailComposeDraft(baseState({ current: dirty, hasActiveHold: true })), false)
})

test('ConnectedMailCompose wires useLeaveGuard and every locale capitalizes compose.cc consistently with Bcc', () => {
  const composeSource = read('../src/components/features/connected-mail/ConnectedMailCompose.tsx')
  assert.match(composeSource, /useLeaveGuard\(hasUnsavedDraft\)/)
  assert.match(composeSource, /t\('compose\.leaveTitle'\)/)
  assert.match(composeSource, /t\('compose\.leaveBody'\)/)
  assert.match(composeSource, /t\('compose\.leaveStay'\)/)
  assert.match(composeSource, /t\('compose\.leaveDiscard'\)/)

  const expectedCc: Record<(typeof LOCALES)[number], string> = {
    'en-US': 'Cc',
    'en-GB': 'Cc',
    cs: 'Kopie',
    de: 'Cc',
    es: 'Cc',
    fr: 'Cc',
    it: 'Cc',
  }

  for (const locale of LOCALES) {
    const catalog = JSON.parse(read(`../src/i18n/locales/${locale}/mailConnections.json`)) as {
      compose: Record<string, string>
    }
    assert.equal(catalog.compose.cc, expectedCc[locale], `${locale} compose.cc must be capitalized`)
    for (const key of ['leaveTitle', 'leaveBody', 'leaveStay', 'leaveDiscard'] as const) {
      assert.equal(typeof catalog.compose[key], 'string', `${locale} compose.${key} must exist`)
      assert.ok(catalog.compose[key].trim().length > 0, `${locale} compose.${key} must be non-empty`)
    }
  }
})
