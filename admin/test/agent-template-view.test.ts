import assert from 'node:assert/strict'
import test from 'node:test'

import { listingMatches, templateListing, templateNotes } from '../src/components/features/agent-templates/template-offer.js'
import { newTemplatePackage } from '../src/components/features/agent-templates/new-template-package.js'
import { packageWithMember, validateTemplatePackage } from '../src/components/features/agent-templates/template-member.js'
import { AGENT_PACKAGE_FORMAT, AgentPackageSchema, type AgentPackage } from '@nessie/schemas/agent-packages'

import {
  agentTemplateAgentPath,
  agentTemplateChanges,
  agentTemplatePath,
  agentTemplatePublishBlock,
  agentTemplateState,
  linksTo,
  newTemplateAgentPath,
  packageAgentsInOrder,
  packageProblems,
  packageTeamDiagram,
  possibleCoordinators,
  slugFromName,
  withPackageAgent,
  withoutPackageAgent,
} from '../src/components/features/agent-templates/agent-template-view.js'

/**
 * What the Agent templates screens decide without the server
 * (docs/standards/agent-templates.md): how a template's state reads, what
 * stands between a working copy and Publish, and the whole-package edits each
 * screen sends.
 */

const agent = (id: string, name: string) => ({
  id, instructions: `You are ${name}.`, name, personality: '', role: `${name} work`,
})
const team = (): AgentPackage => AgentPackageSchema.parse({
  agents: [agent('lead', 'Lead'), agent('finder', 'Finder'), agent('checker', 'Checker')],
  format: AGENT_PACKAGE_FORMAT,
  interface: 'work',
  key: 'desk',
  lead: 'lead',
  minimumAge: null,
  offeredTo: 'everyone',
  placement: 'store',
  summary: 'Answers questions.',
  team: [
    { from: 'lead', purpose: 'Find it.', to: 'finder' },
    { from: 'finder', purpose: 'Check it.', to: 'checker' },
  ],
})

const check = (state: string) => ({
  completedAt: null, createdAt: '2026-11-18T10:00:00.000Z', digest: 'a'.repeat(64),
  id: '11111111-1111-4111-8111-111111111111', model: null, rubricVersion: 1, scannerVersion: 1,
  state: state as 'clean', subjectId: '22222222-2222-4222-8222-222222222222',
  subjectKind: 'agent_package' as const, units: [],
})

test('a template says what teams get, and news only when there is some', () => {
  assert.equal(agentTemplateState({ hasUnpublishedChanges: false, live: 'shipped' }), 'shipped')
  assert.equal(agentTemplateState({ hasUnpublishedChanges: false, live: 'published' }), 'published')
  assert.equal(agentTemplateState({ hasUnpublishedChanges: true, live: 'shipped' }), 'changes')
  assert.equal(agentTemplateState({ hasUnpublishedChanges: true, live: 'published' }), 'changes')
  // Never published: "changes" would be meaningless, so it says nobody is offered it.
  assert.equal(agentTemplateState({ hasUnpublishedChanges: true, live: 'none' }), 'not_offered')
})

test('Publish waits for a clean check of exactly this working copy', () => {
  const block = (input: { check?: string; changes?: boolean; revision?: number }) => agentTemplatePublishBlock({
    check: input.check ? check(input.check) : null,
    hasUnpublishedChanges: input.changes ?? true,
    revision: input.revision ?? 3,
  })
  assert.equal(block({ revision: 0 }), 'nothing_to_publish', 'a built-in nobody changed')
  assert.equal(block({ changes: false, check: 'clean' }), 'nothing_to_publish')
  assert.equal(block({}), 'not_checked')
  assert.equal(block({ check: 'pending' }), 'checking')
  assert.equal(block({ check: 'checking' }), 'checking')
  assert.equal(block({ check: 'clean' }), null)
  assert.equal(block({ check: 'blocked' }), 'check_found_problem')
  assert.equal(block({ check: 'uncertain' }), 'check_unsure')
  assert.equal(block({ check: 'oversized' }), 'check_too_large')
  assert.equal(block({ check: 'unavailable' }), 'check_could_not_finish')
})

test('each screen has its own address, and a name becomes a key nobody else has', () => {
  assert.equal(agentTemplatePath('sales-director'), '/admin/advanced/agent-templates/sales-director')
  assert.equal(agentTemplateAgentPath('desk', 'finder'), '/admin/advanced/agent-templates/desk/agents/finder')
  assert.equal(newTemplateAgentPath('desk'), '/admin/advanced/agent-templates/desk/add-agent')
  assert.equal(slugFromName('Fact Checker', new Set(), 30), 'fact-checker')
  assert.equal(slugFromName('  Zákaznická péče!  ', new Set(), 30), 'zakaznicka-pece')
  assert.equal(slugFromName('3 wise agents', new Set(), 30), 'wise-agents', 'a key starts with a letter')
  assert.equal(slugFromName('Finder', new Set(['finder']), 30), 'finder-2')
  assert.equal(slugFromName('!!!', new Set(), 30), 'agent')
  assert.ok(slugFromName('a very long name for an agent in a template', new Set(), 30).length <= 30)
})

test('the team reads lead first, level by level, and is drawn with each job under its name', () => {
  const pkg = team()
  assert.deepEqual(packageAgentsInOrder(pkg).map((entry) => entry.id), ['lead', 'finder', 'checker'])
  const graph = packageTeamDiagram(pkg, (id) => `/x/${id}`)
  assert.deepEqual(graph.nodes[1], { caption: 'Finder work', href: '/x/finder', id: 'finder', label: 'Finder' })
  assert.deepEqual(graph.edges, [{ from: 'lead', to: 'finder' }, { from: 'finder', to: 'checker' }])
  assert.deepEqual(linksTo(pkg, 'checker'), [{ from: 'finder', purpose: 'Check it.', to: 'checker' }])
  // Nobody below an agent may hand it work: that would loop.
  assert.deepEqual(possibleCoordinators(pkg, 'finder').map((entry) => entry.id), ['lead'])
  assert.deepEqual(possibleCoordinators(pkg, 'checker').map((entry) => entry.id), ['lead', 'finder'])
})

test('an edit is one whole package: an agent written with who hands it work, or taken out with its branch', () => {
  const pkg = team()
  const added = withPackageAgent(pkg, agent('writer', 'Writer'), [{ from: 'lead', purpose: 'Write it.' }])
  assert.deepEqual(added.agents.map((entry) => entry.id), ['lead', 'finder', 'checker', 'writer'])
  assert.deepEqual(linksTo(added, 'writer'), [{ from: 'lead', purpose: 'Write it.', to: 'writer' }])
  assert.deepEqual(packageProblems(added), [])

  // Changing who hands an agent work replaces its links and leaves the others.
  const moved = withPackageAgent(pkg, { ...agent('checker', 'Checker'), role: 'checks twice' },
    [{ from: 'lead', purpose: 'Check it for me.' }])
  assert.deepEqual(linksTo(moved, 'checker'), [{ from: 'lead', purpose: 'Check it for me.', to: 'checker' }])
  assert.equal(moved.agents.find((entry) => entry.id === 'checker')?.role, 'checks twice')
  assert.equal(moved.team.length, 2)
  // The lead has no links to it, whatever is passed.
  assert.deepEqual(withPackageAgent(pkg, agent('lead', 'Boss'), [{ from: 'finder', purpose: 'No.' }]).team, pkg.team)

  // Removing an agent takes what only it led to; the lead is never removed.
  const without = withoutPackageAgent(pkg, 'finder')
  assert.deepEqual(without.agents.map((entry) => entry.id), ['lead'])
  assert.deepEqual(without.team, [])
  assert.deepEqual(withoutPackageAgent(pkg, 'lead'), pkg)
  // An agent somebody else also hands work to stays.
  const shared = withPackageAgent(pkg, agent('checker', 'Checker'),
    [{ from: 'finder', purpose: 'Check it.' }, { from: 'lead', purpose: 'Check mine.' }])
  assert.deepEqual(withoutPackageAgent(shared, 'finder').agents.map((entry) => entry.id), ['lead', 'checker'])

  // What a person has not finished is said before it is sent.
  const unlinked = withPackageAgent(pkg, agent('stray', 'Stray'), [])
  assert.match(packageProblems(unlinked).join(' '), /"Stray" is not reached from the lead/u)
})

test('the changes are what teams would notice, short ones first and texts last', () => {
  const live = team()
  assert.deepEqual(agentTemplateChanges(live, structuredClone(live)), [])
  // Never offered: every agent is new to teams.
  assert.deepEqual(agentTemplateChanges(null, live).map((change) => change.kind),
    ['agent_added', 'agent_added', 'agent_added'])

  const draft = withoutPackageAgent(withPackageAgent(structuredClone(live), {
    ...agent('finder', 'Finder'), instructions: 'You are Finder. Name every source.', level: 'lowest',
  }, [{ from: 'lead', purpose: 'Find it and say where.' }]), 'checker')
  draft.summary = 'Answers questions with sources.'
  const changes = agentTemplateChanges(live, draft)
  assert.deepEqual(changes.map((change) => change.kind === 'setting' ? `setting:${change.field}`
    : change.kind === 'text' ? `text:${change.which}` : change.kind),
  ['setting:summary', 'setting:level', 'agent_removed', 'setting:team', 'text:instructions'])
  const level = changes.find((change) => change.kind === 'setting' && change.field === 'level')
  assert.deepEqual(level, { after: 'lowest', agentName: 'Finder', before: '', field: 'level', kind: 'setting' })
})

test('member edits keep imported settings and exact tools and update the original links', () => {
  const pkg = team()
  const existing = pkg.agents.find(item => item.id === 'finder')!
  existing.settings = { todosEnabled: true }
  existing.tools = { on: ['read'], off: ['write'] }
  const next = packageWithMember(pkg, existing, {
    name: '  Research  ', role: 'Investigate', instructions: 'Work with sources.', personality: '', level: '',
    skill: 'reading', pageSkills: ' index, glossary ', categories: [], limitTools: true,
    handedBy: [{ from: 'lead', purpose: ' Find sources. ' }],
  })
  const updated = next.agents.find(item => item.id === existing.id)!
  assert.equal(updated.name, 'Research')
  assert.deepEqual(updated.tools, existing.tools)
  assert.deepEqual(updated.settings, existing.settings)
  assert.deepEqual(updated.pageSkills, ['index', 'glossary'])
  assert.equal(updated.toolCategories, undefined)
  assert.equal(linksTo(next, existing.id)[0]?.purpose, 'Find sources.')
  assert.deepEqual(linksTo(next, 'checker'), linksTo(pkg, 'checker'))
  assert.equal(linksTo(pkg, existing.id)[0]?.purpose, 'Find it.')
  assert.equal(validateTemplatePackage(next).problems, undefined)
})

test('a tool category limit survives an app selection, an unrelated edit and reopening the package', () => {
  for (const apps of [[], [{ catalogueKey: 'helpdesk', name: 'Help desk', toolIds: ['read_ticket'] }]]) {
    const pkg = team()
    const lead = pkg.agents[0]!
    lead.apps = apps
    lead.toolCategories = ['web']
    const change = {
      name: 'Lead', role: 'Updated job', instructions: lead.instructions, personality: '', level: '' as const,
      skill: '', pageSkills: '', limitTools: true, handedBy: [],
    }
    const saved = AgentPackageSchema.parse(packageWithMember(pkg, lead, { ...change, categories: ['web'] }))
    const reopened = saved.agents[0]!
    assert.deepEqual(reopened.toolCategories, ['web'])
    assert.deepEqual(reopened.apps, apps)
    const empty = packageWithMember(saved, reopened, { ...change, categories: [] }).agents[0]!
    assert.deepEqual(empty.toolCategories, [], 'choosing no category still limits builtins')
    assert.deepEqual(empty.apps, apps)
    const unlimited = packageWithMember(saved, reopened, { ...change, categories: [], limitTools: false })
    assert.equal(unlimited.agents[0]?.toolCategories, undefined)
    assert.deepEqual(unlimited.agents[0]?.apps, apps)
  }
})

test('adding an agent never overwrites a namesake or saves an unreachable team member', () => {
  const pkg = team()
  const next = packageWithMember(pkg, undefined, {
    name: 'Finder', role: 'Research', instructions: 'Investigate.', personality: '', level: 'lowest',
    skill: '', pageSkills: 'discarded', categories: [], limitTools: false, handedBy: [],
  })
  assert.equal(next.agents.length, pkg.agents.length + 1)
  assert.equal(new Set(next.agents.map(item => item.id)).size, next.agents.length)
  assert.equal(next.agents.at(-1)?.pageSkills, undefined)
  assert.ok(validateTemplatePackage(next).problems?.length)
})

test('template drafts keep their notes and accept only configured setup steps for the store', () => {
  const draft = templateNotes(team(), '  Sign in  ', 'Talk to the lead')
  const edited = templateListing(draft, {
    teamInterface: 'family', age: 18, summary: ' Recheck sources ', offeredTo: 'everyone',
    purpose: 'incorrect placement', setupSteps: ['unknown'],
  })
  assert.equal(edited.purpose, undefined)
  assert.equal(edited.setupSteps, undefined)
  assert.equal(edited.summary, 'Recheck sources')
  assert.equal(edited.install, 'Sign in')
  assert.equal(edited.minimumAge, 18)
  assert.equal(edited.interface, 'family')
  const without = templateNotes(edited, '', ' ')
  assert.ok(!('install' in without) && !('afterImport' in without))
  assert.equal(edited.afterImport, 'Talk to the lead')
})

test('a listing stays saved only while all offered fields still match the working copy', () => {
  const fields = {
    teamInterface: 'work', age: 12, summary: ' Verify claims ', offeredTo: 'everyone',
    purpose: 'Check sources', setupSteps: ['research', 'clients_role'],
  } as const
  const draft = templateListing(team(), fields)
  assert.ok(listingMatches(draft, { ...fields, setupSteps: ['clients_role', 'research'] }))
  assert.ok(!listingMatches(draft, { ...fields, summary: '' }))
  assert.ok(!listingMatches(draft, { ...fields, teamInterface: 'family' }))
  assert.ok(!listingMatches(draft, { ...fields, age: null }))
  assert.ok(!listingMatches(draft, { ...fields, offeredTo: 'adults' }))
  assert.ok(!listingMatches(draft, { ...fields, setupSteps: ['research'] }))
  const sub = templateListing({ ...draft, placement: 'sub_agent' }, fields)
  assert.ok(listingMatches(sub, fields))
  assert.ok(!listingMatches(sub, { ...fields, purpose: 'Check dates' }))
})

test('a new sub-agent starts with one lead and its summary as purpose', () => {
  const parsed = newTemplatePackage({ name: 'Desk', role: 'Lead', summary: 'Reviews research.',
    instructions: 'Check every source.', placement: 'sub_agent', key: 'desk' })
  assert.ok(parsed.success)
  assert.equal(parsed.data.purpose, parsed.data.summary)
  assert.equal(parsed.data.agents[0]?.id, parsed.data.lead)
})
