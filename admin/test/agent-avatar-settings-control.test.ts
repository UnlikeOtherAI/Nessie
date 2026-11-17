import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')
    .replaceAll('\r\n', '\n')

test('agent details put the avatar editor at the agent detail surface for its editors only', () => {
  const drawer = readSource('../src/components/features/agents/AgentDetailDrawer.tsx')
  const identityBlock = readSource('../src/components/features/agents/AgentIdentityBlock.tsx')

  // Who may edit is the agent's ownership state, not the organization owner
  // role, and that derivation lives in one place beside the server's.
  assert.match(drawer, /const canEdit = useCanEditAgent\(agent\)/)
  // The avatar editor lives once, in the shared identity block both the
  // detail page header and this drawer compose.
  assert.match(drawer, /<AgentIdentityBlock agent=\{agent\} canEditAvatar=\{canEdit\} \/>/)
  assert.match(identityBlock, /<AgentAvatarQuickEdit agent=\{agent\} canEdit=\{canEditAvatar\} size=\{avatarSize\} \/>/)
})

test('the avatar pencil opens a modal, built on the shared Dialog shell, with a prompt, AI generation, upload, and a confirmed remove', () => {
  const source = readSource('../src/components/features/agents/AgentAvatarQuickEdit.tsx')

  // Pencil on the avatar itself opens the modal.
  assert.match(source, /aria-label=\{t\('avatar\.editNamed', \{ name: displayName \}\)\}/)
  assert.match(source, /<PencilIcon \/>/)
  // Generate with a free-text prompt. It describes THIS picture and nothing
  // after it — the durable look is the separate style field beside it.
  assert.match(source, /t\('avatar\.generate'\)/)
  assert.match(source, /placeholder=\{t\('avatar\.promptPlaceholder'\)\}/)
  assert.match(source, /avatarChanges\.generate\(\n\s+prompt,/)
  // Upload path still routes through the cropper.
  assert.match(source, /t\('avatar\.upload'\)/)
  assert.match(source, /<CircleImageCropper/)
  // The modal shell is the shared Dialog — its own close control and focus
  // trap come for free, rather than a second hand-rolled scrim.
  assert.match(source, /<Dialog onClose=\{close\} open=\{open\}/)
  assert.match(source, /title=\{t\('avatar\.namedTitle', \{ name: displayName \}\)\}/)
  // Removing the custom avatar is confirmed, not a one-click destructive action.
  assert.match(source, /onClick=\{\(\) => setRemoveConfirmOpen\(true\)\}/)
  assert.match(source, /<ConfirmDialog/)
  assert.match(source, /destructive/)
  assert.match(source, /t\('avatar\.removeImage'\)/)
  assert.match(source, /hasCustom && !generated/)
})

test('the agent page header is the one avatar editor, fed the unsaved draft', () => {
  const header = readSource('../src/components/features/agents/page/AgentPageHeader.tsx')
  const page = readSource('../src/components/features/agents/page/AgentPage.tsx')
  const quickEdit = readSource('../src/components/features/agents/AgentAvatarQuickEdit.tsx')

  // The page's avatar is the same pencil-modal component, not a second panel
  // implementation, fed the live draft so a generated picture reflects edits
  // not saved yet.
  assert.match(header, /<AgentAvatarQuickEdit/)
  assert.match(header, /avatarContext=\{avatarContext\}/)
  assert.match(page, /avatarContext=\{\{/)
  // Both doorways go through the shared mutation hook.
  assert.match(quickEdit, /useAgentAvatarChanges\(\n {4}agent\.id,/)
})

test('agent avatar generation has an announced spinning progress indicator', () => {
  const quickEdit = readSource('../src/components/features/agents/AgentAvatarQuickEdit.tsx')
  const indicator = readSource('../src/components/features/agents/AgentAvatarGenerationIndicator.tsx')

  assert.match(quickEdit, /avatarChanges\.isGenerating \? <AgentAvatarGenerationIndicator/)
  assert.match(indicator, /animate-spin/)
  assert.match(indicator, /role="status"/)
})

test('the dialog shows the team’s portrait style and offers another for one portrait', () => {
  const quickEdit = readSource('../src/components/features/agents/AgentAvatarQuickEdit.tsx')
  const changes = readSource('../src/components/features/agents/useAgentAvatarChanges.ts')
  const has = (source: string, text: string) => assert.ok(source.includes(text), `expected: ${text}`)

  // The style is the team's: read for this person with their team passed down,
  // so the middle of the cascade reaches the dialog. Nothing here writes it.
  has(quickEdit, "useScopedSettings('user', [SETTING_KEYS.agentAvatarStyle], me?.context.teamId ?? null)")
  assert.ok(!quickEdit.includes('useWriteScopedSetting'), 'the dialog never writes the style')
  // One cascade, one gate: a style locked above greys the control and says
  // which level decided, and the one-off style is not sent, because the
  // server would ignore it.
  has(quickEdit, '<ScopedSettingGate setting={styleSetting}>')
  has(quickEdit, 'oneOff && !styleLocked ? { preset: oneOff } : undefined')
  has(changes, '...(style ? { style } : {})')
  // The doorway to the page that owns the style, and what a drawing costs.
  has(quickEdit, 'openRoute(AGENT_PORTRAITS_PATH)')
  has(quickEdit, "t('avatar.costNote')")
})
