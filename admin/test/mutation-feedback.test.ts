import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The mutation-error-feedback ratchet (docs/plans/2026-09-05-admin-architecture-review
 * audit 09-F3).
 *
 * `retry: 0` on mutations means one network blip is one permanently lost user
 * action, and 43 of 144 mutation-bearing components surfaced nothing at all
 * on failure — the checkbox, the toggle, the save just stayed as it was, with
 * no signal that the server refused it. `packages/client-core/src/QueryProvider.tsx`
 * now carries an app-wide `MutationCache.onError` default (wired to a toast
 * in `admin/src/providers/QueryProvider.tsx`), so nothing is silently
 * swallowed any more at runtime — but this walks `src` and holds every call
 * site to its own explicit handling too, the same ratchet idiom as
 * `centred-modal-a11y.test.ts`: a file with `.mutate(`/`.mutateAsync(` reads
 * its own error (`onError`, `catch`, `toFormErrors` or `formErrorMessage`),
 * or it is named below with a reason. The list is exact in both directions —
 * a new unconverted call site fails, and an entry that no longer needs to be
 * one fails too.
 */

const SRC = fileURLToPath(new URL('../src', import.meta.url))

const walk = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })

const stripComments = (source: string): string =>
  source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => line.replace(/(^|\s)\/\/.*$/, '$1'))
    .join('\n')

const MUTATE_CALL = /\.mutate(?:Async)?\(/
// Any of these reads the rejection: an inline `onError`, a `try`/`catch`
// or `.catch(`, either of the two shared helpers in facades/forms/form-errors.ts,
// the billing helper, the SMS one (facades/sms/error-message.ts), which
// renders a refusal's code as a sentence beside the action, or `useAutosave`,
// whose refusal is the screen's one SaveStatus line ("Couldn't save · Retry"),
// or the Tables one (components/features/tables/refusals.ts), which renders a
// refusal's code as the interface's own sentence beside the action. Finance books
// maps a refused mutation to the alert and recovery action in the connection setup.
const READS_ITS_OWN_ERROR = new RegExp([
  '\\bonError\\b', '\\bcatch\\b', '\\btoFormErrors\\b', '\\bformErrorMessage\\b',
  '\\bbillingActionErrorMessage\\b', '\\bsmsErrorMessage\\b', '\\buseAutosave\\b',
  '\\.autosave\\.error\\b', '\\btableRefusalMessage\\b', '\\bbooksErrorKey\\s*\\(',
].join('|'))

/**
 * Files that call a mutation with no local `onError`/`catch`/`toFormErrors`/
 * `formErrorMessage` as of 2026-09-05 — computed by this file's own scan
 * (`node --test` re-runs it every time, so the list cannot drift silently).
 * The app-wide toast default still catches every one of these at runtime;
 * this is debt to convert to an explicit surface, not a live bug report.
 */
const REASON = 'Swallowed before the app-wide MutationCache.onError default (audit 09-F3) — '
  + 'not converted by this change. Runtime failures now toast; add onError/catch/'
  + 'toFormErrors/formErrorMessage here, then delete this line.'

const MUTATION_FEEDBACK_ALLOWLIST: Record<string, string> = {
  'components/features/projects/ProjectKickoffCard.tsx':
    'The card shows interview.failed and dismiss.isError as a FormError above its two buttons.',
  'components/features/sms/useNumberCalls.ts':
    'NumberCalls on the web and in Admin reads start.error and transfer.error next to the affected call.',
  'components/features/sms/useNumberDestination.ts':
    'NumberDestination and native NumberRouting show smsAction.error and voiceAction.error by destination.',
  'components/features/sms/useNumberOwner.ts':
    'NumberOwner and native NumberRouting show action.error under the owner choice.',
  'components/features/sms/usePrepaidForm.ts':
    'TeamNumberPrepaid and native NumberPrepaid read action.error for credit recovery or a billing error.',
  'components/features/task-sets/useBatchJob.ts':
    'TaskSetDetailPage and native Batch show action.error. Both editors await the update and show autosave failures.',
  'components/features/usage/usePriceForm.ts':
    'PricingDialog and native Pricing keep the editor open and show save.error below the rates.',
  'pages/admin/EnterprisePage.tsx':
    'useDomainSettings combines save, test and remove errors. DomainSettings renders that feedback in an alert.',
  'pages/admin/native-admin/AgentInstructions.ts':
    'Restore shows restoreFailed. Reconcile reads the HTTP status to distinguish a stale draft from denied access.',
  'pages/admin/native-admin/AgentMemories.tsx':
    'The setting has its own notice. The memory sheet displays edit, forget and reliability errors together.',
  'pages/admin/native-admin/AppAccounts.tsx':
    'Toolset failures are matched to the account ID. A failed disconnect stays in its confirmation sheet.',
  'pages/admin/native-admin/BillingRegion.ts':
    'useOrganisationRegion maps save.error to the region-error notice below the choices.',
  'pages/admin/native-admin/Enterprise.tsx':
    'useDomainSettings combines the three writes. Save errors appear in the sheet and other errors on the page.',
  'pages/admin/native-admin/ModelProfiles.tsx':
    'useProfileEditor awaits the write. The profile sheet displays refusal and offers retry for failed autosaves.',
  'pages/admin/native-admin/OpsHealth.tsx':
    'Refresh invalidates the health query, whose error offers retry. A failed redraw has a separate notice.',
  'pages/admin/native-admin/ProfileTelephone.tsx':
    'useTelephoneProfile picks the latest operation. Its errorKey appears in the number-error notice.',
  'pages/admin/native-admin/SiteAgentEditor.tsx':
    'The editor shows the active create or update error and keeps a failed removal in its confirmation sheet.',
  'pages/admin/native-admin/StoreInstall.tsx':
    'The install sheet displays install.error through agentStoreErrorMessage or the setup error.',
  'pages/admin/native-admin/StoreListing.tsx':
    'The confirmation sheet reads error from the active remove or withdraw action and keeps the reason for retry.',
  'pages/admin/native-admin/SupervisedConversations.tsx':
    'A failed download changes the selected attachment row to attachment.downloadFailed. The row can retry.',
  'pages/project/SharedBoardPage.tsx':
    'The ticket dialog renders save.isError as a FormError and stays open with the draft for a retry.',
  'pages/project/settings/BoardSharingSection.tsx':
    'The sharing dialog renders save.isError as a FormError and stays open with the chosen team and access.',
  'components/features/agents/page/AgentCoreDrafts.tsx':
    'Draft review renders reconcile.isError beside the choice, explains forbidden and stale versions, and offers Retry for other failures.',
  'components/features/channels/TicketPriorityControl.tsx':
    'Save renders save.isError beside the priority field. A revision conflict keeps the draft for review and retry.',
  'components/features/channels/WebSearchResultsCard.tsx':
    'EvidenceQuestion renders refresh.isError as an inline alert beside the preserved question and Refresh search button.',
  'components/features/knowledge/PageAutosaveEditor.tsx':
    'Saving moved to usePageAutosave, which catches a refused save and shows it on the editor. What remains here is '
    + 'Publish, which has always relied on the app-wide MutationCache.onError toast, as the reader\'s Publish does.',
  'family/notes/FamilyNotesPage.tsx':
    'New note hands its create to NewNoteDialog, which awaits it, catches the rejection and shows "could not" in the '
    + 'dialog.',
  'components/features/comms/newsletter/designs/BrandSettings.tsx':
    'Each write reads its rejection with .then(saved, refused): useBrandWrite shows the refusal in that row\'s own '
    + 'FormError, and the trade choice hands its promise to SavedSelect, which catches it and shows it under the select.',
  'facades/person-settings/hooks.ts':
    'useSetPersonColour and useSetFormOfAddress hand the scoped-setting write to their own mutation, so a refusal '
    + 'reaches PersonColourChoice and FormOfAddressField, which show it under the control.',
  'family/lists/FamilyListsPage.tsx':
    'New list hands createBoard.mutateAsync to ListNameDialog, whose catch claims the error and shows '
    + '"could not create" under the name field.',
  'family/lists/ListView.tsx':
    'Rename hands updateBoard.mutateAsync to ListNameDialog, whose catch claims the error and shows '
    + '"could not rename" under the name field; remove uses ConfirmMutationDialog, which catches and renders failures.',
  'pages/settings/SecretsPanel.tsx':
    'Create hands createSecret.mutateAsync to CreateSecretDialog (FormDialog), which catches rejections and '
    + 'renders the error inside the dialog; revoke uses ConfirmMutationDialog, which catches and renders failures.',
  'facades/team-calendar/availability-settings.ts':
    'useSetWorkingHours and useSetTimeOff hand the scoped-setting write to their own mutation, so a refusal reaches '
    + 'WorkingHoursEditor and TimeOffEditor, whose onError shows it under the control.',
  'facades/team-calendar/hooks.ts':
    'useSetCalendarVisibility hands the scoped-setting write to its own mutation, so a refusal reaches the caller, '
    + 'CalendarVisibilityChoice, which shows it under the control.',
  'family/setup/useSetupProgress.ts':
    'Returns the save itself: FamilySetupPage awaits it and says under the step that it was not saved.',
  'family/chat/useAssistantChat.ts':
    'open() rejects to the screen that asked: AskNessie, ChildHelpersCard, YourHelpers and usePhotoToList each '
    + 'catch it and say beside the action that the chat could not be opened.',
  'family/chat/useFamilyChatActions.ts':
    'Every action returns its promise to the screen that asked: FamilyNewChatPage and FamilyChatManage read the '
    + 'rejection in the second argument of `.then` and show "could not" beside the action.',
  'pages/admin/OrganizationSsoPage.tsx':
    'The UOA continuation renders open.isError through the existing FormError, with distinct reauthentication and unavailable messages.',
  'pages/admin/ModelProfilesPage.tsx':
    'Hands its write to ModelProfilesScreen, whose useAutosave reads the refusal onto the one SaveStatus line.',
  'components/features/agent-portraits/AgentPortraitsSettings.tsx':
    'Hands both style writes to PortraitStylePanel, whose useAutosave catches a rejected save and shows '
    + '"could not save" under the picker; a refused redraw start renders startRedraw.isError in PortraitRedrawOffer.',
  'facades/executors/useT3OrganizeSiteAgent.ts':
    'The page tool returns the typed refusal from mutateT3Session to its caller. The facade maps transport failures '
    + 'to not_sent or unknown, and the tool reports page_retired if the target went away.',
  'components/features/comms/newsletter/SetupRows.tsx':
    'Each row hands its write to SavedSelect or SavedTextField (SavedFields.tsx), which catches the rejection and '
    + 'says the refusal under the control that made it.',
  'components/features/comms/newsletter/SubscriberAlertSettings.tsx':
    'Each preference write goes through SavedSelect (SavedFields.tsx), which catches a rejected save and shows '
    + 'the failure beside the select that made it.',
  'components/features/agents/AgentOwnershipState.tsx': REASON,
  'components/features/agents/todos/AgentTodosTab.tsx':
    'TodoItemEditor awaits these callbacks and catches rejected promises into visible field/form errors.',
  'components/features/channels/panels/ChannelPersonalAssistantPresences.tsx': REASON,
  'components/features/dashboards/DashboardCanvas.tsx': REASON,
  'components/features/knowledge/AttachmentsDrawer.tsx': REASON,
  'components/features/knowledge/comments/CommentsSection.tsx': REASON,
  'components/features/knowledge/comments/useAnnotationActions.ts': REASON,
  'components/features/knowledge/notes/PageNotesLayer.tsx': REASON,
  'components/features/knowledge/useKnowledgeMutations.ts': REASON,
  'components/features/workflow-tools/ToolReviewActions.tsx': REASON,
  'components/features/workflow-tools/ToolReviewBar.tsx': REASON,
  'components/features/workflows/WorkflowInstallationDetail.tsx': REASON,
  'components/features/workflows/WorkflowRunDetail.tsx': REASON,
  'components/features/projects/kanban/TaskDocuments.tsx': REASON,
  'facades/connections/authorization.ts':
    'The awaited authorization promise propagates start and launcher errors to GoogleConnect, '
    + 'ConnectionPermissions and CommsAccountSections, which render their own inline errors. '
    + 'The Google permissions browser suite verifies these failure surfaces.',
  'layouts/admin-shell/user-menu/StatusSection.tsx': REASON,
  'pages/OpsHealthPage.tsx': REASON,
  'components/features/channels/workspace/ChannelWorkspace.tsx':
    'The Join press predates the app-wide MutationCache.onError default and still relies on it: a refused '
    + 'join toasts. The file passed only while the start handler of the agent home, now useAgentSessionHome, lived here.',
  'pages/WorkflowsPage.tsx': REASON,
  'pages/channels/ThreadInboxCard.tsx': REASON,
  'components/features/channels/workspace/ChannelConversationSurface.tsx':
    'The restricted-message mutation passes its rejected promise to RestrictedMessageCard, which catches it and renders an inline error.',
  'components/features/channels/workspace/useChannelTitleFavorite.ts': REASON,
  'components/features/channels/useDocumentStreamDialog.tsx':
    'Stop in the leave confirmation cancels every document being written and lets the navigation go, so a refused '
    + 'cancel has no screen left to say so on and relies on the app-wide MutationCache.onError toast, as it always '
    + 'has. The call passed only while this hook shared DocumentStreamDialog.tsx with the popup\'s own Stop.',
  'pages/project/ProjectBoardTab.tsx': REASON,
  'facades/comms/records.ts':
    'useDecideCommsRecord rethrows a refused Approve or Cancel to CommsRecordLines, which catches it and says '
    + 'records.decideError beside the entry\'s buttons.',
}

type MutationFile = {
  guarded: boolean
  path: string
}

// Some components render the mutation's failure directly beside the control.
const showsMutationNotices = (source: string): boolean => {
  const calls = [...source.matchAll(/(?<![.\w])(\w+)\.mutate(?:Async)?\(/g)]
  const guardPattern = /(?<![.\w])(\w+\.isError(?:\s*\|\|\s*\w+\.isError)*)\s*(?:&&|\?)/g
  const displayed = [...source.matchAll(guardPattern)]
    .filter((guard) => {
      const notice = source.slice(guard.index + guard[0].length)
      return /^\s*(?:\(\s*)?(?:<(?:Notice|FormError)\b|<p\b[^<>]*\brole=["']alert["'])/.test(notice)
    })
    .flatMap((guard) => [...guard[1]!.matchAll(/(\w+)\.isError/g)].map((part) => part[1]))
  // Native lists publish a notice instead of rendering JSX. Count only a
  // labelled danger notice inserted directly under the mutation's own guard.
  const nativeGuard = /\bif \((?:\w+ && )?(\w+\.isError(?: \|\| \w+\.isError)*)\)\s*/g
  for (const guard of source.matchAll(nativeGuard)) {
    const after = source.slice(guard.index + guard[0].length)
    const insert = /^(?:\w+|\(sheet\?\.items \?\? items\))\.(?:push|unshift)\(\{([^{}]+)\}\)/.exec(after)
    const row = insert?.[1]
    if (row && /\bkind: 'notice'/.test(row) && /\btone: 'danger'/.test(row) && /\blabel:/.test(row)) {
      for (const part of guard[1]!.matchAll(/(\w+)\.isError/g)) displayed.push(part[1])
    }
  }
  return calls.length > 0 && calls.length === [...source.matchAll(/\.mutate(?:Async)?\(/g)].length
    && calls.every((call) => displayed.includes(call[1]))
}

test('a native notice reports the failed write on the list or its open sheet', () => {
  const row = "{ id: 'failed', kind: 'notice', tone: 'danger', label: message }"
  const send = 'save.mutate(value); '
  const report = 'if (save.isError) items.push(' + row + ')'
  assert.ok(showsMutationNotices(send + report))
  assert.ok(showsMutationNotices(send + 'if (save.isError) (sheet?.items ?? items).unshift(' + row + ')'))
  assert.ok(!showsMutationNotices(send + report.replace('save.isError', 'query.isError')))
  assert.ok(!showsMutationNotices(send + report.replace('danger', 'success')))
  assert.ok(!showsMutationNotices(send + report.replace('if (', 'if (!')))
  assert.ok(!showsMutationNotices(send + 'remove.mutate(id); ' + report))
})

test('an inline notice must belong to the mutation that can fail', () => {
  assert.ok(showsMutationNotices('save.mutate(value); {save.isError && <Notice />}'))
  assert.ok(showsMutationNotices('save.mutate(value); {save.isError ? <FormError /> : null}'))
  assert.ok(showsMutationNotices('save.mutate(value); {save.isError ? (\n<p role="alert"/> ) : null}'))
  assert.ok(!showsMutationNotices('save.mutate(value); {settings.isError ? <FormError /> : null}'))
  assert.ok(showsMutationNotices('add.mutate(value); bind.mutate(id); '
    + '{add.isError || bind.isError ? <p role="alert"/> : null}'))
  assert.ok(!showsMutationNotices('save.mutate(value); {save.isError && <p role="note"/>}'))
  assert.ok(!showsMutationNotices('save.mutate(value); {query.isError && <Notice />}'))
  assert.ok(!showsMutationNotices('save.mutate(value); remove.mutate(id); {save.isError && <Notice />}'))
})

const mutationFiles: MutationFile[] = []
for (const path of walk(SRC).filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))) {
  const source = stripComments(readFileSync(path, 'utf8'))
  if (!MUTATE_CALL.test(source)) continue
  mutationFiles.push({
    guarded: READS_ITS_OWN_ERROR.test(source) || showsMutationNotices(source),
    path: relative(SRC, path).replaceAll('\\', '/'),
  })
}

test('the scan finds the admin\'s mutation call sites at all', () => {
  // A detector that silently matches nothing would make every assertion
  // below vacuous, which is how this class of test rots.
  assert.ok(
    mutationFiles.length >= 100,
    `expected the admin's mutation-bearing files, found ${mutationFiles.length}`,
  )
})

test('every mutation call site reads its own error or is allowlisted', () => {
  const offenders = mutationFiles
    .filter((file) => !file.guarded && !(file.path in MUTATION_FEEDBACK_ALLOWLIST))
    .map((file) => file.path)
  assert.deepEqual(
    offenders,
    [],
    `${offenders.join(', ')}: a mutation call with no onError/catch/toFormErrors/formErrorMessage `
    + 'in the file. Add one, surface the failure (a form error or a toast), or add this file to '
    + 'MUTATION_FEEDBACK_ALLOWLIST in admin/test/mutation-feedback.test.ts with a reason.',
  )
})

test('no mutation-feedback exception has stopped needing to be one', () => {
  for (const [path, reason] of Object.entries(MUTATION_FEEDBACK_ALLOWLIST)) {
    const file = mutationFiles.find((candidate) => candidate.path === path)
    assert.ok(
      file,
      `${path}: listed in MUTATION_FEEDBACK_ALLOWLIST, but it no longer calls a mutation. `
      + 'Delete the entry.',
    )
    assert.ok(
      !file.guarded,
      `${path}: now reads its own error (onError/catch/toFormErrors/formErrorMessage). `
      + 'Delete the entry.',
    )
    assert.ok(
      reason.length >= 40,
      `${path}: an exception carries a reason explaining why it is not yet converted.`,
    )
  }
})
