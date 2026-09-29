import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import i18n from '../src/i18n/i18n.js'
import { initializeTestLocalization } from './support/localization-assertions.js'

import {
  PROJECT_SETTINGS_SECTIONS,
  projectSections,
  projectSettingsPath,
} from '../src/navigation/project-sections'
import {
  projectChangeRefusal,
  projectDeleteRefusal,
} from '../src/pages/project/settings/project-settings-presentation'

await initializeTestLocalization()

/**
 * A project's one Settings page (admin overhaul plan §6.5): its sections, the
 * address of each, and what it says when the server refuses a change.
 */

const source = (path: string): string =>
  readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('Settings holds six sections, in strip order, and General is the bare address', () => {
  assert.deepEqual([...PROJECT_SETTINGS_SECTIONS], [
    'general', 'people', 'boards', 'fields', 'sources', 'computers',
  ])
  assert.equal(projectSettingsPath('p1'), '/projects/p1/settings')
  assert.equal(projectSettingsPath('p1', 'general'), '/projects/p1/settings')
  assert.equal(projectSettingsPath('p1', 'people'), '/projects/p1/settings?section=people')
  // `sources` is the value the app page's hand-off already carries
  // (`?section=sources&connect=`); its label is Connected tools.
  assert.equal(projectSettingsPath('p1', 'sources'), '/projects/p1/settings?section=sources')
  assert.match(source('pages/project/ProjectSettingsPage.tsx'), /projectSettings\.sectionLabels\.\$\{value\}/)
})

test('Computers left the project’s sections for Settings, and Boards opens the working board', () => {
  const sections = projectSections({ isScrum: true, projectId: 'p1' })
  assert.deepEqual(sections.map((section) => section.id), [
    'overview', 'board', 'backlog', 'insights', 'docs', 'dashboards', 'settings',
  ])
  assert.equal(sections.find((section) => section.id === 'board')?.to, '/projects/p1/board')
})

test('every doorway into Settings is built by the one helper', () => {
  // The header's Members, the Overview's People tile, the sidebars' Project
  // settings and the board's Configure menu all name Settings through
  // `projectSettingsPath`, never by spelling the query themselves.
  for (const path of [
    'components/features/projects/ProjectPageHeader.tsx',
    'components/features/projects/project-navigation-tiles.ts',
    'layouts/admin-shell/ProjectsSidebarNav.tsx',
    'layouts/admin-shell/useAdminShell.ts',
    'pages/project/ProjectView.tsx',
    'pages/project/BoardSettingsPage.tsx',
  ]) {
    assert.match(source(path), /projectSettingsPath\(/, `${path} spells a Settings address itself`)
  }
})

test('visibility copy is presented through stable translated keys', () => {
  const sourceText = source('pages/project/settings/ProjectGeneralSection.tsx')
  assert.match(sourceText, /projectSettings\.visibility\.\$\{value\}Description/)
  assert.match(sourceText, /projectSettings\.visibility\.\$\{visibility\}Consequence/)
  assert.match(i18n.t('projectSettings.visibility.publicDescription', { ns: 'projects' }), /organisation can find and view/)
})

test('change refusals use localized copy and never expose raw server prose', async () => {
  assert.match(
    projectChangeRefusal(new ApiClientError('raw', 'TEAM_NAME_MANAGED_BY_SSO', 409)),
    /team name is managed by your sign-in provider/,
  )
  assert.doesNotMatch(
    projectChangeRefusal(new ApiClientError('raw', 'TEAM_NAME_MANAGED_BY_SSO', 409)),
    /UnlikeOtherAI/,
  )
  assert.match(
    projectChangeRefusal(new ApiClientError('raw', 'TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO', 409)),
    /Project membership is managed by your sign-in provider/,
  )
  assert.match(projectChangeRefusal(new ApiClientError('Something new', 'NEW_CODE', 409)), /Could not save the project changes/)
  await i18n.changeLanguage('cs')
  assert.match(projectChangeRefusal(new ApiClientError('raw', 'TEAM_NAME_MANAGED_BY_SSO', 409)), /Název týmu spravuje/)
  await i18n.changeLanguage('en-GB')
})

test('a refused delete lists every reason at once, each with where to fix it', () => {
  const refusal = new ApiClientError('first', 'PROJECT_HAS_KNOWLEDGE', 409, {
    blocks: [
      { code: 'PROJECT_HAS_KNOWLEDGE', count: 2, message: 'raw knowledge' },
      { code: 'PROJECT_HAS_EXECUTORS', count: 1, message: 'raw executors' },
      { code: 'PROJECT_HAS_EXTERNAL_TEAMS', count: 1, message: 'raw teams UnlikeOtherAI' },
    ],
  })
  const blocks = projectDeleteRefusal('p1', refusal)
  assert.equal(blocks.length, 3)
  assert.deepEqual(blocks[0]?.doorway, { label: 'Open project documents', to: '/projects/p1/docs' })
  assert.deepEqual(blocks[1]?.doorway, { label: 'Open shared computers', to: '/admin/computers' })
  assert.equal(blocks[2]?.doorway, undefined)
  // None of the server's own words, which name executors and the provider.
  for (const block of blocks) assert.doesNotMatch(block.sentence, /executor|UnlikeOtherAI|knowledge space/i)
  // A refusal with no list is still said.
  assert.equal(projectDeleteRefusal('p1', new ApiClientError('raw', 'PROJECT_NOT_EMPTY', 409)).length, 1)
  assert.match(projectDeleteRefusal('p1', new Error('Offline')).at(0)?.sentence ?? '', /Could not delete this project/)
})

test('the board directory, the edit and members dialogs and the legacy redirects are gone', () => {
  for (const path of [
    'pages/project/ProjectBoardsPage.tsx',
    'pages/project/ProjectExecutorsTab.tsx',
    'pages/channels/ChannelProjectOverviewPage.tsx',
    'components/shared/EditProjectDialog.tsx',
    'components/shared/ProjectMembersDialog.tsx',
    'navigation/LegacyProjectBoardSettingsRedirect.tsx',
    'navigation/LegacyProjectLabelsRedirect.tsx',
  ]) {
    assert.throws(() => source(path), /ENOENT/, `${path} still exists`)
  }
  const router = source('router.tsx')
  for (const retired of ["'/channels/projects/:projectId'", "'/projects/:projectId/boards'", "'/projects/:projectId/executors'"]) {
    assert.ok(!router.includes(`path: ${retired}`), `${retired} is still routed`)
  }
})
