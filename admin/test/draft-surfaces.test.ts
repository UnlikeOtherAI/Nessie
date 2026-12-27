import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { storableComposerAttachments } from '../src/components/features/channels/composer-draft'
import type { StagedAttachment } from '../src/components/features/channels/useComposerAttachments'

const read = (relativePath: string): string =>
  readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')

// Every surface that holds a person's unsent words, and the entity its draft is
// keyed by (docs/navigation/overview.md → "Drafts"). A surface added to the admin that
// keeps such state in `useState` alone belongs on this list, not beside it.
const ADOPTED_SURFACES: {
  file: string
  key: string
  label: string
  draftHook?: { file: string; call: RegExp }
}[] = [
  {
    file: 'components/features/channels/useChannelComposer.ts',
    key: 'draftKey',
    label: 'the channel, DM, reply and drawer composers (one hook)',
  },
  {
    file: 'components/features/channels/useChannelMessageActions.tsx',
    key: "draftKey('message-edit', editingMessageId)",
    label: 'message inline edit',
  },
  {
    file: 'components/features/projects/kanban/TaskDialog.tsx',
    // A new ticket's draft is scoped to its project/board (or `new:global` for
    // the global Create menu, `new-in:<epicId>` for an epic's child, or the
    // source's own scope). An open ticket keeps none because each field saves.
    key: "draftKey('task', taskCreateDraftScope({",
    label: 'the new-task dialog',
  },
  {
    file: 'components/features/projects/kanban/TaskCommentComposer.tsx',
    key: "draftKey('task-comment', taskId)",
    label: 'the ticket comment composer',
  },
  {
    file: 'components/features/agents/designer/useAgentDesigner.ts',
    key: "draftKey('agent-designer', agentId ? null : 'new')",
    label: 'New agent',
  },
  {
    file: 'components/features/knowledge/PageEditor.tsx',
    // Provider-owned drafts and existing pages win; new native drafts belong to one space/folder.
    key: "draftKey('kb-page', draftIdentity ?? page?.id ?? newDraftIdentity)",
    label: 'the knowledge page editor',
  },
  {
    file: 'components/features/triggers/TriggerEditorDialog.tsx',
    draftHook: {
      file: 'components/features/triggers/useTriggerEditorDraft.ts',
      call: /\buseTriggerEditorDraft\(\{[^}]*\bdraftId\b[^}]*\btrigger\b/,
    },
    // A doorway that prefills the editor (the board's column menu) keeps its
    // own create draft, so it never inherits the Triggers page's.
    key: "draftKey('trigger', trigger?.id ?? draftId ?? 'new')",
    label: 'the trigger editor',
  },
]

for (const surface of ADOPTED_SURFACES) {
  test(`${surface.label} keeps its draft through useDraft, keyed by its entity`, () => {
    const { draftHook } = surface
    if (draftHook) {
      assert.match(read(surface.file), draftHook.call, `${surface.file} must pass its entity to the draft hook`)
    }
    const draftFile = draftHook?.file ?? surface.file
    const source = read(draftFile)
    assert.match(
      source,
      /\buseDraft(<[^>]+>)?\(/,
      `${draftFile} must hold its unsent state in useDraft, not useState alone`,
    )
    assert.ok(
      source.includes(surface.key),
      `${draftFile} must key its draft on ${surface.key}`,
    )
    if (surface.file === 'components/features/knowledge/PageEditor.tsx') {
      assert.match(source, /const newDraftIdentity = newPageDraftIdentity\(spaceId, parentPageId\)/)
      const identity = source.slice(source.indexOf('const newPageDraftIdentity ='),
        source.indexOf('const PageEditor ='))
      assert.match(identity, /spaceId \? JSON\.stringify\(\['new', spaceId, parentPageId \?\? null\]\)/,
        'new document drafts must stay distinct across destination spaces and parent folders')
      assert.match(source, /\buseDraft<PageDraft>\(storageKey,/,
        'the entity-scoped storage key must reach the durable draft hook')
    }
  })

  test(`${surface.label} never asks whether to discard a draft`, () => {
    const source = surface.draftHook
      ? `${read(surface.file)}\n${read(surface.draftHook.file)}`
      : read(surface.file)
    // The one confirm that stays is `useLeaveGuard`'s streaming-document one,
    // and it lives nowhere near these files.
    // A call, not the word: several of these files carry a comment about the
    // blocking `window.confirm` they replaced.
    assert.doesNotMatch(source, /window\.confirm\s*\(/)
    assert.doesNotMatch(source, /[Dd]iscard changes/)
    assert.doesNotMatch(source, /[Dd]iscard\?/)
  })
}

test('the channel composer keys its draft per channel and the reply panel per root', () => {
  const draftKeys = read('components/features/channels/composer-draft.ts')
  assert.match(draftKeys, /channelComposerDraftKey[\s\S]*draftKey\('composer', channelId\)/)
  assert.match(draftKeys, /replyComposerDraftKey[\s\S]*draftKey\('reply', rootMessageId\)/)

  // The reset-on-channel-change leak the plan names: both the text and the
  // staged attachments have to be keyed, or they follow the person.
  assert.match(draftKeys, /attachments: StagedAttachment\[\]/)
  assert.match(draftKeys, /text: string/)

  // A conversation is its own unsent draft (agent conversations): the key is
  // the thread inside one, and the channel — unchanged — in a room's General
  // thread, so no existing draft is orphaned.
  const messageSurface = read('components/features/channels/workspace/useChannelMessageSurface.ts')
  // An agent DM's home keeps the first message of a conversation that is not
  // open yet under its own key (`agentHomeComposerDraftKey`).
  assert.match(messageSurface, /draftKey: firstMessage\s+\? firstMessage\.draftKey : channelComposerDraftKey\(/)
  assert.match(messageSurface, /channelComposerDraftKey\(inConversation \? threadId : activeChannel\?\.id\)/)
  assert.match(draftKeys, /agentHomeComposerDraftKey[\s\S]*draftKey\('agent-home', channelId\)/)
  const replyPanel = read('components/features/channels/thread-panel/ThreadReplyPanel.tsx')
  assert.match(replyPanel, /draftKey: replyComposerDraftKey\(openRootMessageId\)/)
  const agent = read('components/features/channels/ChannelAgentInfoDrawer.tsx')
  assert.match(agent, /draftKey: agentPanelDraftKey\(activeThreadId, selectedAgentRecord\?\.id\)/)
  assert.match(agent, /addressedAgent: selectedAgentRecord \?\? undefined/)
  assert.doesNotMatch(agent, /canSetGoal|channelComposerDraftKey|mentionRef\.current\?\.clear\(/)
})

test('only finished file references reach the stored draft — never file bytes', () => {
  const uploaded: StagedAttachment = { attachmentId: 'stored-upload', clientId: 'upload', filename: 'report.pdf',
    sizeBytes: 4, pct: 100, status: 'done' }
  const provider: StagedAttachment = { clientId: 'provider', filename: 'existing.pdf', sizeBytes: 4,
    pct: 100, status: 'done', emailFileFingerprint: 'a'.repeat(64) }
  const unreferenced: StagedAttachment = { clientId: 'unreferenced', filename: 'missing.pdf', sizeBytes: 4,
    pct: 100, status: 'done' }
  assert.deepEqual(storableComposerAttachments([
    { ...uploaded, status: 'uploading' }, { ...uploaded, status: 'error' }, unreferenced, uploaded, provider,
  ]), [uploaded, provider])
  const source = read('components/features/channels/composer-draft.ts')
  assert.doesNotMatch(source, /\bFile\b/)
  assert.doesNotMatch(source, /dataBase64|ArrayBuffer|Blob/)
})

test('a composer draft carrying a detected credential is never stored', () => {
  const source = read('components/features/channels/composer-draft.ts')
  assert.match(source, /detectSecrets\(draft\.text\)\.length > 0/)
})

test('the composers send one idempotency key per unsent draft', () => {
  const composer = read('components/features/channels/useChannelComposer.ts')
  assert.match(composer, /currentDraft\.sendAttempt/)
  assert.match(composer, /clientMessageId: sendAttempt\.clientMessageId/)
  // Successful acknowledgement clears the attempt with its draft; an
  // unresolved result keeps it in the entity-keyed draft for safe replay.
  assert.match(composer, /attachments\.clearStaged\(\)[\s\S]*?clearDraft\(\)/)

  const hooks = read('facades/messages/hooks.ts')
  assert.match(hooks, /clientMessageId\?: string/)
})

test('the conditional writes send If-Match and never ask in a blocking dialog', () => {
  const dashboards = read('facades/dashboards/hooks.ts')
  assert.match(dashboards, /'if-match': String\(revision\)/)
  const workflows = read('facades/workflows/hooks.ts')
  assert.match(workflows, /'if-match': String\(expectedVersion\)/)

  // A dashboard arrangement saves as it is dragged, so a refusal reloads the
  // live layout and the status line says why; nothing is left to keep.
  const arrangement = read('components/features/dashboards/useDashboardLayoutAutosave.ts')
  assert.match(arrangement, /DASHBOARD_REVISION_CONFLICT/)
  assert.match(arrangement, /invalidateQueries\(\{ queryKey: dashboardKeys\.detail\(dashboardId\) \}\)/)
  const dashboardPage = read('pages/project/ProjectDashboardPage.tsx')
  assert.match(dashboardPage, /common\('autosave\.conflict'\)/)
  assert.doesNotMatch(dashboardPage, /useDraft|keepMine|takeTheirs/)
  // The workflow designer still renders keep-mine / take-theirs.
  const designerHeader = read('components/features/workflow-designer/WorkflowDesignerHeader.tsx')
  assert.match(designerHeader, /t\('keepMine'\)/)
  assert.match(designerHeader, /t\('takeTheirs'\)/)
  const workflowsCopy = JSON.parse(read('i18n/locales/en-GB/workflows.json')) as {
    keepMine: string; takeTheirs: string
  }
  assert.equal(workflowsCopy.keepMine, 'Keep mine')
  assert.equal(workflowsCopy.takeTheirs, 'Take theirs')
})

test('Escape on an inline edit closes the editor without discarding the draft', () => {
  const source = read('components/features/channels/useChannelMessageActions.tsx')
  // cancelEdit closes only; the text stays under the message's draft key and
  // is cleared by a successful save.
  assert.match(source, /const cancelEdit = useCallback\(\(\) => \{\s*setEditingMessageId\(null\)\s*\}/)
  assert.match(source, /editDraft\.clear\(\)/)
})
