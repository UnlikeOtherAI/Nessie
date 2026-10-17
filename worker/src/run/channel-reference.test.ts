import assert from 'node:assert/strict'
import test from 'node:test'
import { getScopedChannelSlug } from './channel-slugs.js'
import { describeBoundChannelIds } from './pa-tools/bound-channel-references.js'
import { formatChannelRef, formatQualifiedChannelMarkdownLink } from './pa-tools/tool-output.js'

const projectGeneral = {
  id: 'project-general', label: 'general', slug: 'general',
  project: { id: 'decisions', name: 'Email Decisions [review]', channelRoot: false },
  team: { name: 'Selected team', project: { name: 'Wrong legacy anchor' } },
}

test('channel references and scoped lookup keys use actual owning project, never the team anchor', () => {
  assert.equal(getScopedChannelSlug(projectGeneral), 'email-decisions-review/general')
  assert.equal(
    formatQualifiedChannelMarkdownLink(projectGeneral),
    '[#Email Decisions \\[review\\]/general](/channels/project-general)',
  )
  assert.match(formatChannelRef(projectGeneral), /Email Decisions \[review\]/)
  assert.doesNotMatch(formatChannelRef(projectGeneral), /Wrong legacy anchor/)
  const projectless = { ...projectGeneral, project: null }
  assert.equal(getScopedChannelSlug(projectless), 'general')
  assert.equal(formatChannelRef(projectless), '#general (Team workspace / Selected team)')
  assert.doesNotMatch(formatChannelRef(projectless), /Wrong legacy anchor/)
})

test('binding summaries preserve saved IDs when two rooms share General', () => {
  const standalone = {
    ...projectGeneral, id: 'standalone-general',
    project: { id: 'rooms', name: 'Rooms', channelRoot: true },
  }
  const references = new Map([[
    standalone.id, standalone,
  ], [projectGeneral.id, projectGeneral]])
  assert.equal(getScopedChannelSlug(standalone), 'general')
  assert.equal(formatQualifiedChannelMarkdownLink(standalone), '[#general](/channels/standalone-general)')
  assert.match(formatChannelRef(standalone), /Standalone channels/)
  assert.doesNotMatch(formatChannelRef(standalone), /Rooms/)
  const summary = describeBoundChannelIds([projectGeneral.id], references)
  assert.ok(summary.endsWith('(/channels/project-general)'))
  assert.doesNotMatch(summary, /standalone-general|Rooms/)
  assert.equal(describeBoundChannelIds(['not-returned'], references), 'not in any visible channel')
})
