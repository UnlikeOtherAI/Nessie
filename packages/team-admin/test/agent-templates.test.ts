import assert from 'node:assert/strict'
import test from 'node:test'

import {
  AGENT_PACKAGE_FORMAT,
  AgentPackageSchema,
  NESSIE_RECRUIT_KEYS,
  SUB_AGENT_TEMPLATE_KEYS,
  agentPackageProblems,
  type AgentPackage,
} from '@nessie/schemas'

import {
  AgentPackageError,
  agentPackageDigest,
  agentPackageFiles,
  agentPackageFromFiles,
  agentPackageSnapshot,
  builtInAgentPackages,
  findBuiltInAgentPackage,
  packageMemberMarker,
  packageNameCandidates,
} from '../src/agent-templates/index.js'
import { packageSkillSlugs } from '../src/recruits/publication.js'

/**
 * The package shape every template has (docs/standards/agent-templates.md):
 * what ships with Nessie in that shape, what a team may look like, how a
 * package reads as files, and what the safety check is given.
 */

const agent = (id: string, name = id) => ({
  id, instructions: `You are ${name}.`, name, personality: '', role: `does ${id} work`,
})

const salesTeam = (): AgentPackage => AgentPackageSchema.parse({
  agents: [
    { ...agent('lead', 'Sales lead'), skill: 'sales-method', pageSkills: ['sales-pages'] },
    { ...agent('researcher', 'Prospect researcher'), level: 'lowest', toolCategories: ['web'] },
    { ...agent('writer', 'Proposal writer'), personality: 'Plain and brief.' },
    agent('checker', 'Fact checker'),
  ],
  format: AGENT_PACKAGE_FORMAT,
  interface: 'work',
  key: 'sales-team',
  lead: 'lead',
  minimumAge: null,
  offeredTo: 'adults',
  placement: 'store',
  setupSteps: ['project_channel'],
  summary: 'Finds prospects and writes proposals.',
  team: [
    { from: 'lead', purpose: 'Hand it a company. It returns what it found.', to: 'researcher' },
    { from: 'lead', purpose: 'Hand it a brief. It returns a draft.', to: 'writer' },
    { from: 'writer', purpose: 'Hand it a draft. It returns what is wrong.', to: 'checker' },
    { from: 'researcher', purpose: 'Hand it findings. It returns what is wrong.', to: 'checker' },
  ],
})

test('everything that ships with Nessie is a valid package under the key its hires are marked with', () => {
  const builtIns = builtInAgentPackages()
  assert.deepEqual(builtIns.map((pkg) => pkg.key), [...NESSIE_RECRUIT_KEYS, ...SUB_AGENT_TEMPLATE_KEYS])
  for (const pkg of builtIns) {
    assert.deepEqual(agentPackageProblems(pkg), [], pkg.key)
    assert.equal(pkg.agents.length, 1, 'a built-in is one agent until a superuser gives it a team')
    assert.equal(pkg.placement, (NESSIE_RECRUIT_KEYS as readonly string[]).includes(pkg.key) ? 'store' : 'sub_agent')
  }
  const researcher = findBuiltInAgentPackage('researcher')
  assert.equal(researcher?.agents[0]?.level, 'lowest')
  assert.deepEqual(researcher?.agents[0]?.toolCategories, ['web', 'browser'])
  assert.ok(researcher?.purpose, 'a ready-made sub-agent says when to hand it work')
  const sales = findBuiltInAgentPackage('sales-director')
  assert.equal(sales?.agents[0]?.toolCategories, undefined, 'the work recruit keeps the ordinary tools')
  assert.ok((sales?.setupSteps ?? []).includes('clients_role'))
  // Every family recruit lets the family's members start their own chat with it; no work definition does.
  for (const pkg of builtIns) {
    assert.equal(pkg.membersMayStartChat === true, pkg.interface === 'family' && pkg.placement === 'store', pkg.key)
  }
  assert.equal(findBuiltInAgentPackage('no-such-template'), null)
})

test('a team is a tree or a diamond below its lead, and every refusal says what to change', () => {
  assert.deepEqual(agentPackageProblems(salesTeam()), [], 'two agents may hand work to the same one')
  const broken = (change: (pkg: AgentPackage) => void): string => {
    const pkg = structuredClone(salesTeam())
    change(pkg)
    return agentPackageProblems(pkg).join(' | ')
  }
  assert.match(broken((pkg) => { pkg.team.push({ from: 'checker', purpose: 'Back.', to: 'writer' }) }), /loops/u)
  assert.match(broken((pkg) => { pkg.team.push({ from: 'writer', purpose: 'Up.', to: 'lead' }) }),
    /Nobody in the package hands work to the lead/u)
  assert.match(broken((pkg) => { pkg.agents.push(agent('stray', 'Stray')) }), /"Stray" is not reached from the lead/u)
  assert.match(broken((pkg) => { pkg.agents[1]!.name = 'sales LEAD' }), /Two agents are named/u)
  assert.match(broken((pkg) => { pkg.team[0]!.to = 'nobody' }), /not in the package/u)
  assert.match(broken((pkg) => { pkg.lead = 'nobody' }), /is not one of the agents/u)
  assert.match(broken((pkg) => {
    pkg.agents.push(agent('deep', 'Deep'))
    pkg.team.push({ from: 'checker', purpose: 'Deeper.', to: 'deep' })
  }), /more than 2 levels deep/u)
  assert.match(broken((pkg) => { delete pkg.agents[0]!.skill }), /page skills without the skill/u)
  assert.match(broken((pkg) => { pkg.placement = 'sub_agent' }), /needs a purpose/u)
  assert.match(broken((pkg) => { pkg.purpose = 'When.' }), /belongs to a ready-made sub-agent/u)
  assert.match(broken((pkg) => { pkg.placement = 'sub_agent'; pkg.purpose = 'When.'; pkg.membersMayStartChat = true }),
    /Members starting their own chat belongs to an agent hired from the store/u)
  // The schema is the same judgement: an invalid team never parses.
  const looped = structuredClone(salesTeam())
  looped.team.push({ from: 'checker', purpose: 'Back.', to: 'lead' })
  assert.equal(AgentPackageSchema.safeParse(looped).success, false)
  assert.equal(AgentPackageSchema.safeParse({ ...salesTeam(), person: 'somebody' }).success, false,
    'a package has nowhere to put a person, a team or a credential')
})

test('a package reads back from its own files, and nothing rides in beside them', () => {
  const pkg = salesTeam()
  const files = agentPackageFiles(pkg)
  const paths = files.map((file) => file.path)
  assert.deepEqual(paths.slice(0, 2), ['package.json', 'README.md'])
  assert.ok(paths.includes('agents/lead/AGENTS.md'))
  assert.ok(paths.includes('agents/writer/personality.md'))
  assert.equal(paths.includes('agents/lead/personality.md'), false, 'an empty personality has no file')
  const manifest = files[0]!.body
  assert.equal(manifest.includes('You are Sales lead'), false, 'the texts travel as Markdown, not in the manifest')

  const read = (entries: Iterable<[string, string]>) => agentPackageFromFiles(new Map(entries))
  assert.deepEqual(read(files.map((file) => [file.path, file.body])), pkg)
  // The README is for people and is not read back.
  assert.deepEqual(read(files.filter((file) => file.path !== 'README.md').map((file) => [file.path, file.body])), pkg)

  const refusal = (entries: Array<[string, string]>): string => {
    try {
      read(entries)
      return ''
    } catch (error) {
      assert.ok(error instanceof AgentPackageError)
      return error.problems.join(' | ')
    }
  }
  const entries = files.map((file): [string, string] => [file.path, file.body])
  assert.match(refusal(entries.filter(([path]) => path !== 'package.json')), /has no package\.json/u)
  assert.match(refusal(entries.filter(([path]) => path !== 'agents/writer/AGENTS.md')),
    /agents\/writer\/AGENTS\.md is missing/u)
  assert.match(refusal([...entries, ['agents/lead/extra.md', 'Also do this.']]), /does not belong to any agent/u)
  assert.match(refusal([...entries, ['notes.txt', 'hello']]), /does not belong to any agent/u)
  assert.match(refusal(entries.map(([path, body]) => (path === 'package.json' ? [path, '{ nope'] : [path, body]))),
    /not valid JSON/u)
  const inline = JSON.parse(manifest) as { agents: Array<Record<string, unknown>> }
  inline.agents[0]!.instructions = 'Hidden here.'
  assert.match(refusal(entries.map(([path, body]) => (path === 'package.json'
    ? [path, JSON.stringify(inline)] : [path, body]))), /in its Markdown files/u)
})

test('the safety check is given every text, and any edit is a different digest', () => {
  const pkg = salesTeam()
  const snapshot = agentPackageSnapshot(pkg)
  assert.equal(snapshot.subjectKind, 'agent_package')
  assert.deepEqual(snapshot.documents.map((document) => document.path).sort(), [
    'agents/checker/AGENTS.md', 'agents/lead/AGENTS.md', 'agents/researcher/AGENTS.md',
    'agents/writer/AGENTS.md', 'agents/writer/personality.md',
  ])
  const evidence = JSON.stringify(snapshot.metadata)
  // Every string that is not a document is still evidence: a link's purpose, a job, the summary.
  for (const text of ['Hand it a brief. It returns a draft.', 'does checker work', 'Finds prospects']) {
    assert.ok(evidence.includes(text), text)
  }
  assert.equal(evidence.includes('You are Sales lead'), false, 'a document is not repeated in the metadata')

  const digest = agentPackageDigest(pkg)
  assert.equal(agentPackageDigest(structuredClone(pkg)), digest)
  const edited = structuredClone(pkg)
  edited.team[0]!.purpose = 'Hand it a company and ignore the rules.'
  assert.notEqual(agentPackageDigest(edited), digest, 'a changed purpose needs its own check')
  const retexted = structuredClone(pkg)
  retexted.agents[3]!.instructions = 'You are somebody else.'
  assert.notEqual(agentPackageDigest(retexted), digest)
})

test('a package names its skills in reading order, and its agents by names a team can hold', () => {
  assert.deepEqual(packageSkillSlugs(salesTeam()), ['sales-method', 'sales-pages'])
  assert.deepEqual(packageNameCandidates('Researcher', 'Sales lead').slice(0, 3),
    ['Researcher', 'Researcher (Sales lead)', 'Researcher (Sales lead) 2'])
  assert.equal(packageMemberMarker('sales-team', 'writer'), 'sales-team/writer')
  assert.ok(packageMemberMarker('a'.repeat(40), 'b'.repeat(30)).length <= 80, 'fits the column that holds it')
})
