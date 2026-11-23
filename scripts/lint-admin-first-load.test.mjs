import assert from 'node:assert/strict'
import test from 'node:test'

import { isDoorwayModule, isFeatureModule, staticSpecifiers } from './lint-admin-first-load.mjs'

test('static imports are found; types and import() are not', () => {
  const source = [
    "import { Dialog } from './Dialog'",
    "import type { Props } from './types'",
    "import { type A, type B } from './only-types'",
    "import { type A, value } from './mixed'",
    "import './side-effect.css'",
    "export { helper } from './helper'",
    "export type { Shape } from './shape'",
    "export * from './barrel'",
    "const Lazy = lazy(() => import('./LazyDialog'))",
    'import {',
    '  one,',
    '  two,',
    "} from './multi-line'",
    "import React from 'react'",
  ].join('\n')
  assert.deepEqual(staticSpecifiers(source), [
    './Dialog', './mixed', './multi-line', './side-effect.css', './helper', './barrel',
  ])
})

test('the feature zone is features, pages and family sections; boot pages and registries are shell', () => {
  const feature = (rel) => isFeatureModule(`admin/src/${rel}`)
  assert.equal(feature('components/features/comms/AddChannelDialog.tsx'), true)
  assert.equal(feature('pages/ChannelsPage.tsx'), true)
  assert.equal(feature('pages/settings/AccountPage.tsx'), true)
  assert.equal(feature('family/notes/NotesScreen.tsx'), true)
  assert.equal(feature('pages/LoginRoute.tsx'), false)
  assert.equal(feature('pages/login/InvitationTeamEntry.tsx'), false)
  assert.equal(feature('pages/RouteErrorPage.tsx'), false)
  assert.equal(feature('family/notes/routes.tsx'), false)
  assert.equal(feature('family/shell/FamilyShellLayout.tsx'), false)
  assert.equal(feature('components/shared/Dialog.tsx'), false)
  assert.equal(feature('layouts/admin-shell/CommsSidebarNav.tsx'), false)
})

test('a doorway is a feature surface named for how it opens, never a hook or the shared shell', () => {
  const doorway = (rel) => isDoorwayModule(`admin/src/${rel}`)
  assert.equal(doorway('components/features/comms/AddChannelDialog.tsx'), true)
  assert.equal(doorway('components/features/channels/workspace/ChannelInfoDrawers.tsx'), true)
  assert.equal(doorway('components/features/channels/useThoughtProcessDialog.tsx'), false)
  assert.equal(doorway('components/features/channels/TicketDialogOverChat.tsx'), false)
  assert.equal(doorway('components/shared/Dialog.tsx'), false)
})
