import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  reviveMailComposeDraft,
  validateMailComposeRecipients,
} from '../src/components/features/connected-mail/ConnectedMailCompose.js'
import { isWritableProject } from '../src/components/features/connected-mail/MailBridgeDialogs.js'
import { mailPath } from '../src/facades/mail/hooks.js'
import { matchSurface } from '../src/navigation/surfaces.js'
import { readMailSurfaceDoorway } from '../src/components/features/channels/mail-surface-doorway.js'
import { assertTranslationCall } from './support/localization-assertions.js'

const source = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

test('connected mail routes are closed-source, explicit-account surfaces', () => {
  assert.equal(mailPath({ accountId: 'mailbox 1', source: 'mailbox' }), '/channels/inbox/mail/mailbox/mailbox%201')
  assert.equal(matchSurface('/channels/inbox/mail/gmail/account')?.surface.type, 'detail')
  assert.equal(matchSurface('/channels/inbox/mail/gmail/account')?.surface.root, '/channels')
  assert.equal(matchSurface('/channels/inbox/mail/gmail/account/threads/thread')?.surface.type, 'nested')
  assert.equal(matchSurface('/channels/inbox/mail/mailbox/account/compose')?.surface.type, 'flow')
  assert.equal(matchSurface('/mail')?.surface.type, 'detail')
  assert.equal(matchSurface('/mail')?.surface.root, '/comms')
  // Navigation stays generic so its totality check can classify dynamic router
  // samples; ConnectedMailPage itself rejects sources outside gmail|mailbox|microsoft.
  assert.equal(matchSurface('/channels/inbox/mail/unknown/account')?.surface.type, 'detail')
})

test('a compose draft cannot revive quoted provider material or an arbitrary From', () => {
  assert.deepEqual(reviveMailComposeDraft({ to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello' }), {
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello',
  })
  assert.deepEqual(reviveMailComposeDraft({ to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello', quote: 'private mail' }), {
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello',
  })
  assert.equal(reviveMailComposeDraft({ from: 'spoof@example.com', to: 'a@example.com' }), null)
})

test('a local compose draft retains only its durable action identifiers across a reload', () => {
  assert.deepEqual(reviveMailComposeDraft({
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello',
    gmailDraftId: '00000000-0000-4000-8000-000000000001',
    mailboxSendActionId: '00000000-0000-4000-8000-000000000003',
    mailboxSendNeedsCheck: true,
    requestId: '00000000-0000-4000-8000-000000000002',
  }), {
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello',
    gmailDraftId: '00000000-0000-4000-8000-000000000001',
    mailboxSendActionId: '00000000-0000-4000-8000-000000000003',
    mailboxSendNeedsCheck: true,
    requestId: '00000000-0000-4000-8000-000000000002',
  })
  assert.deepEqual(reviveMailComposeDraft({
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello', requestId: 'not-an-id',
  }), { to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello' })
})

test('an accepted Gmail Undo restores only the provider reference, never a previous body or hold', () => {
  const gmailUndoDraftId = '00000000-0000-4000-8000-000000000004'
  const requestId = '00000000-0000-4000-8000-000000000005'
  const fields = { to: '', cc: '', bcc: '', subject: '', body: '' }
  const pointer = { ...fields, gmailUndoDraftId, requestId }
  assert.deepEqual(reviveMailComposeDraft({
    ...pointer, to: 'old@example.test', body: 'Superseded message',
    gmailHeldSend: { draftId: gmailUndoDraftId, sendAfter: new Date().toISOString() },
  }), pointer)
  assert.deepEqual(reviveMailComposeDraft({ ...pointer, gmailUndoDraftId: 'invalid' }), { ...fields, requestId })
  assert.deepEqual(reviveMailComposeDraft({ ...pointer, requestId: 'invalid' }), fields)
})

test('a held Gmail action survives reload so the owner can reconcile its outcome', () => {
  const sendAfter = new Date(Date.now() + 15_000).toISOString()
  assert.deepEqual(reviveMailComposeDraft({
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello',
    gmailHeldSend: { draftId: '00000000-0000-4000-8000-000000000004', sendAfter },
  })?.gmailHeldSend, { draftId: '00000000-0000-4000-8000-000000000004', sendAfter })
  assert.equal(reviveMailComposeDraft({
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello',
    gmailHeldSend: { draftId: 'not-an-id', sendAfter },
  })?.gmailHeldSend, undefined)
  assert.deepEqual(reviveMailComposeDraft({
    to: 'a@example.com', cc: '', bcc: '', subject: 'Hi', body: 'Hello',
    gmailHeldSend: { draftId: '00000000-0000-4000-8000-000000000004', sendAfter: '2020-01-01T00:00:00.000Z' },
  })?.gmailHeldSend, {
    draftId: '00000000-0000-4000-8000-000000000004', sendAfter: '2020-01-01T00:00:00.000Z',
  })
})

test('recipient fields reuse the shared envelope schema before a send mutation', () => {
  assert.deepEqual(validateMailComposeRecipients({
    to: 'Casey <casey@acme.example>', cc: '', bcc: 'copy@example.com', subject: 'Hi', body: 'Hello',
  }), { to: 'Recipients must be bare email addresses.' })
  assert.deepEqual(validateMailComposeRecipients({
    to: 'casey@acme.example', cc: 'bad address', bcc: '', subject: 'Hi', body: 'Hello',
  }), { cc: 'Recipients must be bare email addresses.' })
})

test('mail doorway metadata accepts only identifiers and never content', () => {
  assert.deepEqual(readMailSurfaceDoorway({ mailSurfaceDoorway: { accountId: 'a', mode: 'thread', source: 'gmail', threadId: 't' } }), {
    accountId: 'a', mode: 'thread', source: 'gmail', threadId: 't',
  })
  assert.equal(readMailSurfaceDoorway({ mailSurfaceDoorway: { accountId: 'a', body: 'private', mode: 'account', source: 'gmail' } }), null)
  assert.equal(readMailSurfaceDoorway({ mailSurfaceDoorway: { accountId: 'a', draftId: 'd', mode: 'thread', source: 'gmail', threadId: 't' } }), null)
  assert.equal(readMailSurfaceDoorway({ mailSurfaceDoorway: { accountId: 'a', draftId: 'd', mode: 'compose', source: 'mailbox' } }), null)
})

test('the chat doorway uses session-only offer state and shared dialog navigation', () => {
  const doorway = source('../src/components/features/channels/MailSurfaceDoorway.tsx')
  // The message feed reads a doorway without loading the mail screens, so its
  // reader lives beside the card rather than in it.
  const reader = source('../src/components/features/channels/mail-surface-doorway.ts')
  assert.match(doorway, /sessionStorage/)
  assert.match(doorway, /<Dialog/)
  assert.match(doorway, /useConnectedMailAccounts/)
  assert.match(reader, /MailSurfaceDoorwayMetadataSchema/)
  assert.match(doorway, /readMailSurfaceDoorway\(metadata\)/)
  assert.match(doorway, /open && Boolean\(account\)/)
  // The entitlement recheck goes through the accounts query's throwing refetch,
  // held as a stable handle so the offer effect is not restarted by every
  // account-list change (react-hooks/exhaustive-deps).
  assert.match(doorway, /const refetchAccounts = accounts\.refetch/)
  assert.match(doorway, /refetchAccounts\(\{ throwOnError: true \}\)/)
  // Which doorway owns the overlay is module state, not sessionStorage: a
  // reload does not run effect cleanup, so a stored marker outlived it and
  // disabled auto-open for the rest of the tab. The per-message "offered"
  // record is still sessionStorage — that one is meant to survive a reload.
  assert.match(doorway, /let openDoorwayMessageId: string \| null = null/)
  assert.match(doorway, /openDoorwayMessageId === messageId\) openDoorwayMessageId = null/)
  assert.doesNotMatch(doorway, /'mail-doorway-overlay-open'/)
  assert.match(doorway, /sessionStorage\.setItem\(storageKey/)
  assert.match(doorway, /ownsOverlayMarkerRef/)
  // The account list is only fetched for a message that actually carries a
  // doorway; the chip mounts on every row in the feed.
  assert.match(doorway, /useConnectedMailAccounts\(Boolean\(doorway\)\)/)
  // Both the page and dialog resolve the source before opening a draft.
  const dialog = source('../src/components/features/connected-mail/ConnectedMailComposeDialog.tsx')
  const panels = source('../src/components/features/connected-mail/ConnectedMailPagePanels.tsx')
  assert.match(doorway, /original=\{doorway\.threadId && !doorway\.draftId/)
  assert.match(dialog, /<MailComposeOpening/)
  assert.match(panels, /<MailComposeOpening/)
  assert.match(doorway, /<MailboxWorkspace/)
  assert.match(doorway, /<MailboxThreadList/)
  assert.match(doorway, /doorway\.mode === 'compose' \? account\.canCompose : account\.canRead/)
  assert.match(doorway, /size=\{layout === 'single' \? 'full' : 'xl'\}/)
  assert.doesNotMatch(doorway, /body:|recipients:|send:/)
})

test('compose and reply keep draft references structural and provider-owned', () => {
  const compose = [
    source('../src/components/features/connected-mail/ConnectedMailCompose.tsx'),
    source('../src/components/features/connected-mail/useMailComposeSync.ts'),
    source('../src/components/features/connected-mail/useMailComposeSend.ts'),
    source('../src/components/features/connected-mail/ConnectedMailComposeParts.tsx'),
  ].join('\n')
  const composerFields = source('../src/components/features/connected-mail/ConnectedMailComposerFields.tsx')
  const page = [
    source('../src/pages/ConnectedMailPage.tsx'),
    source('../src/components/features/connected-mail/ConnectedMailPagePanels.tsx'),
    source('../src/components/features/connected-mail/ConnectedMailListPane.tsx'),
    source('../src/components/features/connected-mail/useConnectedMailPageState.ts'),
    source('../src/components/features/connected-mail/connected-mail-page-helpers.ts'),
  ].join('\n')
  assert.match(compose, /useGmailDraft/)
  assert.match(compose, /gmailDraftId \? null : draftKey/)
  assert.match(compose, /activeGmailDraftId \? providerBuffer : localDraft/)
  assert.match(compose, /useUpdateConnectedMailDraft/)
  assert.match(compose, /mailComposeReplyHeaders\(replyTo, replyReference\)/)
  assert.match(compose, /providerDraft\.data\.id !== activeGmailDraftId/)
  assert.match(compose, /editedProviderDraftRef\.current/)
  assert.match(compose, /useAuthSession/)
  assert.match(compose, /\$\{me\.user\.id\}:\$\{me\.context\.organizationId\}/)
  assert.match(compose, /providerDraftRef\.current/)
  assert.match(compose, /Persist the action key before crossing the network boundary/)
  assert.match(compose, /mailboxSendActionId/)
  assert.match(compose, /mailboxSendNeedsCheck/)
  assert.match(compose, /Editing must not mint a fresh send identity/)
  assert.match(compose, /mailbox-delivery-unknown/)
  assertTranslationCall(compose, 'mailConnections', 'compose.deliveryCheck', /delivery state/)
  assert.match(compose, /deriveMailSendOutcome/)
  assert.match(compose, /mailboxSendLocked/)
  const outcomeModel = source('../src/components/features/connected-mail/mail-send-outcome.ts')
  const mailHooks = source('../src/facades/mail/hooks.ts')
  assert.match(outcomeModel, /mailboxAction\?\.state === 'dispatching'/)
  assert.match(outcomeModel, /gmailAction\?\.state === 'dispatching'/)
  assert.match(mailHooks, /await queryClient\.cancelQueries/)
  assert.match(mailHooks, /gmailKeys\.draftStatus\(input\.draftId\)/)
  assert.match(mailHooks, /sendAfter: data\.sendAfter,\s+state: 'sending'/)
  assert.match(mailHooks, /refetchInterval/)
  assert.match(mailHooks, /state === 'dispatching'/)
  assert.doesNotMatch(compose, /mailboxAction\.refetch\(\)/)
  assert.match(compose, /gmailDraftId: gmailAction\.id/)
  assert.doesNotMatch(compose, /createIdempotencyKeyRef|mailboxSendIdempotencyKeyRef/)
  assertTranslationCall(compose, 'mailConnections', 'compose.newGmailDraft', /Gmail draft/)
  assert.match(compose, /undoGmailSend/)
  assert.match(compose, /gmailHeldSend/)
  assert.match(compose, /useGmailDraftStatus/)
  assert.match(compose, /heldGmailSend\?\.draftId \?\? activeGmailDraftId/)
  assert.match(compose, /if \(!newCompose \|\| consumedNewComposeRef\.current\) return/)
  assert.match(compose, /onNewComposeReady\?\.\(\)/)
  assert.match(page, /const completeNewCompose = useCallback/)
  assert.match(compose, /gmailActionLocked/)
  assert.match(compose, /GmailSendOutcomePanel/)
  assert.match(compose, /deriveMailSendOutcome/)
  assert.match(compose, /validateMailComposeRecipients/)
  assert.match(compose, /ConnectedMailComposeInputSchema\.safeParse/)
  assert.match(compose, /onRecipient=\{updateRecipient\}/)
  assert.match(compose, /errors=\{recipientErrors\}/)
  const toField = composerFields.match(/\{[^{}]*\bkey: 'to'[^{}]*\}/)?.[0] ?? ''
  assert.match(toField, /onChange: \(to\) => onRecipient\('to', to\)/)
  assert.match(toField, /error: errors\.to\b/)
  assert.match(composerFields, /format: 'rich'/)
  assert.match(compose, /onGmailUndo\(draftId, freshRequestId\)/)
  assert.match(mailHooks, /resetQueries\(\{ exact: true, queryKey: gmailKeys\.draft\(id\)/)
  assertTranslationCall(compose, 'mailConnections', 'compose.draftReloadFailed', /Gmail draft/)
  assert.match(compose, /!account\.canSend/)
  const outcome = source('../src/components/features/connected-mail/GmailSendOutcomePanel.tsx')
  assertTranslationCall(outcome, 'mailConnections', 'compose.sent', /sent/)
  assertTranslationCall(outcome, 'mailConnections', 'compose.queued', /queued/)
  assertTranslationCall(outcome, 'mailConnections', 'compose.restoring', /restored|restoring/)
  assertTranslationCall(outcome, 'mailConnections', 'compose.updateUnconfirmed', /confirm/)
  assert.match(outcome, /outcome\.kind === 'queued'/)
  assertTranslationCall(outcome, 'mailConnections', 'compose.checkedSent', /Sent/)
  assert.match(page, /searchParams\.get\('draftId'\)/)
  assert.match(page, /navigate\(mailReplyPath\(address, message, mode, activeThreadId\)\)/)
  assert.doesNotMatch(page, /searchParams\.get\('query'\)/)
  assert.match(page, /Search phrases are provider content/)
  // The menu lists the mailboxes, so the page holds no account switcher, and
  // the provider pages behind one fixed page size.
  assert.doesNotMatch(page, /mail\.mailAccount|mail\.itemsPerPage|searchParams\.get\('pageSize'\)/)
  assertTranslationCall(page, 'mailConnections', 'mail.selectConversation', /Select an email/)
  assert.match(page, /onBack=\{layout === 'single' && threadId/)
  assert.match(page, /navigation\?\.performRouteBack\(\)/)
  assert.doesNotMatch(page, /flowOwnsBack=\{layout === 'single' && Boolean\(threadId\)\}/)
})

test('mail content queries never retain a prior account, thread, or draft', () => {
  const mailHooks = source('../src/facades/mail/hooks.ts')
  const gmailHooks = source('../src/facades/gmail/hooks.ts')

  assert.doesNotMatch(mailHooks, /keepPreviousData/)
  assert.doesNotMatch(gmailHooks, /keepPreviousData/)
})

test('unavailable account rows name their remedy instead of offering a dead-end control', () => {
  const page = [
    source('../src/pages/ConnectedMailPage.tsx'),
    source('../src/components/features/connected-mail/ConnectedMailPagePanels.tsx'),
  ].join('\n')
  const accounts = source('../src/components/features/connected-mail/ConnectedMailAccounts.tsx')

  assert.match(accounts, /ConnectedMailAccountRow/)
  assert.match(accounts, /const problem = mailboxProblem\(account\)/)
  assert.match(accounts, /mailboxProblemAction\(problem, t\)/)
  // A shared mailbox's settings open at its team's scope, found on the press.
  assert.match(accounts, /openMailSettings\(account\)/)
  assert.match(page, /openMailSettings\(account\)/)
  assert.match(page, /!account\.canCompose/)
  assertTranslationCall(page, 'mailConnections', 'mail.openSettings', /settings/)
})

test('a mailbox that cannot be read offers its fix, never New email beside it', () => {
  const page = [
    source('../src/pages/ConnectedMailPage.tsx'),
    source('../src/components/features/connected-mail/useConnectedMailPageState.ts'),
  ].join('\n')
  assert.match(page, /const problem = account \? mailboxProblem\(account\) : null/)
  assert.match(page, /account && state\.threadQuery\.isError \?/)
  assert.match(page, /account\?\.canCompose && address && !problemPanel/)
  assert.match(page, /const reader = problemPanel \?\?/)
})

test('MARATHON-BUG-059: mail ticket bridge filters out archived and non-writable projects', () => {
  assert.equal(isWritableProject({ archivedAt: null, viewerCanWrite: true }), true)
  assert.equal(isWritableProject({ archivedAt: undefined }), true)
  assert.equal(isWritableProject({ archivedAt: null, viewerCanWrite: false }), false)
  assert.equal(isWritableProject({ archivedAt: '2026-12-01T00:00:00.000Z', viewerCanWrite: true }), false)
  assert.equal(isWritableProject({ archivedAt: '2026-12-01T00:00:00.000Z', viewerCanWrite: false }), false)

  const bridgeDialogs = source('../src/components/features/connected-mail/MailBridgeDialogs.tsx')
  assertTranslationCall(bridgeDialogs, 'mailConnections', 'bridges.noWritableProjects', /write access/i)
})
