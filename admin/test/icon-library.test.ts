import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { ICON_LINE_PX, ICON_SIZES } from '../src/components/primitives/icons/Icon'
import { ICONS } from '../src/components/primitives/icons/registry'

// The icon library's gate (docs/standards/design-system.md → "One icon
// library"). Navigation and action marks come from
// `components/primitives/icons`, and where an area has moved over, nothing in
// it may draw one of its own.
//
// `ENFORCED_ROOTS` grows as areas move. `DRAWS_ITS_OWN` only shrinks: every
// entry is a file that drew its own marks when its root was first enforced.
// Delete a line in the change that moves the file to the library, and never
// add one for a new file — add the mark to the registry instead.

const sourceRoot = fileURLToPath(new URL('../src/', import.meta.url))
const LIBRARY = 'components/primitives/icons/'
const ENFORCED_ROOTS = ['components/primitives/', 'components/shared/', 'layouts/admin-shell/']

const DRAWS_ITS_OWN: Record<string, string> = {
  'components/primitives/LabelPill.tsx': 'the link and remove marks',
  'components/primitives/PresenceBadge.tsx': 'not a mark: presence is drawn as a status shape',
  'components/shared/ProjectAvatar.tsx': 'not a mark: the picture a project without one gets',
  'components/primitives/TabBar.tsx': 'the overflow chevron',
  'layouts/admin-shell/AlertsBell.tsx': 'the bell',
  'layouts/admin-shell/CreateMenuTrigger.tsx': 'the create menu',
  'layouts/admin-shell/TeamMenu.tsx': 'the team menu',
  'layouts/admin-shell/TeamSwitcher.tsx': 'the team switcher',
  'layouts/admin-shell/TopBar.tsx': 'back and forward',
  'layouts/admin-shell/TopBarSearch.tsx': 'the search glyph',
  'layouts/admin-shell/UserMenuPopover.tsx': 'the account menu',
  'layouts/admin-shell/topbar-navigation.tsx': 'the history button',
  'layouts/admin-shell/user-menu/AccountsSection.tsx': 'the account menu',
  'layouts/admin-shell/user-menu/StatusSection.tsx': 'the account menu',
  'components/shared/AgentVisibilityPill.tsx': 'existing shared marks at first enforcement',
  'components/shared/AssigneePicker.tsx': 'existing shared marks at first enforcement',
  'components/shared/DataTable.tsx': 'existing shared marks at first enforcement',
  'components/shared/Dialog.tsx': 'existing shared marks at first enforcement',
  'components/shared/DropZoneOverlay.tsx': 'existing shared marks at first enforcement',
  'components/shared/EmojiReactionButton.tsx': 'existing shared marks at first enforcement',
  'components/shared/ExpandableTable.tsx': 'existing shared marks at first enforcement',
  'components/shared/PersonPicker.tsx': 'existing shared marks at first enforcement',
  'components/shared/RoomVisibilityGlyph.tsx': 'existing shared marks at first enforcement',
  'components/shared/SessionDebugDialog.tsx': 'existing shared marks at first enforcement',
  'components/shared/SidePanel.tsx': 'existing shared marks at first enforcement',
  'components/shared/TokenInput.tsx': 'existing shared marks at first enforcement',
  'components/shared/channel-members/icons.tsx': 'existing shared marks at first enforcement',
  'components/shared/column-browser/ColumnBrowserItem.tsx': 'existing shared marks at first enforcement',
  'components/shared/file-icons.ts': 'existing shared marks at first enforcement',
  'components/shared/markdown-editor/RichTextToolbar.tsx': 'existing shared marks at first enforcement',
  // Moved here unchanged from components/features, so the Clients menu draws
  // them without loading feature code (docs/standards/admin/first-load.md).
  // Brand and provider marks are identity and stay outside the library.
  'components/shared/CommsProviderMark.tsx': 'not a navigation mark: the networks a channel is on, and their email envelope',
  'components/shared/GoogleProductIcon.tsx': "not a navigation mark: Google's own product marks",
  'components/shared/LifecycleStageMark.tsx': 'the marks and faces a team gives its lifecycle stages',
  'components/shared/MailProviderMark.tsx': "not a navigation mark: the mail services' own marks",
}

const sourceFiles = (directory: string): string[] =>
  readdirSync(`${sourceRoot}${directory}`, { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}${entry.name}`
    if (entry.isDirectory()) return sourceFiles(`${path}/`)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

// A brand mark says whose something is, so `free-brands-svg-icons` is not a
// source of navigation marks and is left alone; so is a type-only import.
const drawsItsOwn = (source: string): boolean =>
  /^import (?!type\b)[^;]*from 'lucide-react'/m.test(source)
  || /from '@fortawesome\/free-(?:solid|regular)-svg-icons'/.test(source)
  || /<svg[\s>]/.test(source)

const enforced = ENFORCED_ROOTS
  .flatMap((root) => sourceFiles(root))
  .filter((path) => !path.startsWith(LIBRARY))

test('where the library is enforced, no new file draws a mark of its own', () => {
  const offenders = enforced
    .filter((path) => drawsItsOwn(readFileSync(`${sourceRoot}${path}`, 'utf8')))
    .filter((path) => !(path in DRAWS_ITS_OWN))
  assert.deepEqual(
    offenders,
    [],
    'these files draw their own marks; name the mark in components/primitives/icons/registry.ts '
      + 'and render it with <Icon name="…" /> instead',
  )
})

test('the list of files still drawing their own marks only shrinks', () => {
  const stale = Object.keys(DRAWS_ITS_OWN).filter((path) =>
    !existsSync(`${sourceRoot}${path}`)
    || !drawsItsOwn(readFileSync(`${sourceRoot}${path}`, 'utf8')))
  assert.deepEqual(stale, [], 'these files no longer draw their own marks; delete their lines')
  for (const path of Object.keys(DRAWS_ITS_OWN)) {
    assert.ok(
      ENFORCED_ROOTS.some((root) => path.startsWith(root)),
      `${path} is outside every enforced root`,
    )
  }
})

test('the library owns navigation strokes and the smaller corner badge', () => {
  const registry = readFileSync(`${sourceRoot}${LIBRARY}registry.ts`, 'utf8')
  const imports = [...registry.matchAll(/from '([^']+)'/g)].map((match) => match[1])
  assert.deepEqual(imports, ['lucide-react', '../../../lib/project-icon-geometry'],
    'the registry draws from lucide with the shared web/native shortcut geometry')

  // The design system's 1.8 stroke on a 24-unit grid, at the 16px it names.
  assert.equal(ICON_SIZES.md, 16)
  assert.equal(Number(((ICON_LINE_PX * 24) / ICON_SIZES.md).toFixed(2)), 1.8)

  const icon = readFileSync(`${sourceRoot}${LIBRARY}Icon.tsx`, 'utf8')
  assert.match(icon, /absoluteStrokeWidth/, 'the line, not the stroke, is what stays constant')
  assert.match(icon, /absoluteStrokeWidth: true, strokeWidth: ICON_LINE_PX/)
  assert.equal(ICON_SIZES.badge, 6)
})

test('every mark the menus draw today has a name in the library', () => {
  const needed = [
    // Controls.
    'chevronDown', 'plus', 'ellipsis', 'star', 'settings', 'lock', 'channel', 'refresh', 'users', 'shortcutArrow', 'reorder',
    // Admin, Your settings and Clients.
    'person', 'team', 'organisation', 'checklist', 'aiModels', 'connections', 'computer', 'apps',
    'automations', 'barChart', 'credits', 'security', 'tools', 'accessRules', 'pricing',
    'telemetry', 'announcements', 'health', 'mobilePush', 'debug', 'notifications', 'appearance',
    'smile', 'dashboard', 'inbox', 'conversations', 'unassigned', 'mailboxes', 'savedReplies',
    'database', 'contacts',
    // A project's sections.
    'gauge', 'columns', 'book', 'pieChart',
    // The Documents tree.
    'history', 'share', 'home', 'folder', 'layers', 'bot', 'fileText', 'spreadsheet', 'fileImage',
  ]
  const missing = needed.filter((name) => !(name in ICONS))
  assert.deepEqual(missing, [])
})
