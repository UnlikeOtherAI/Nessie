import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { NESSIE_RECRUIT_KEYS, SUB_AGENT_TEMPLATE_KEYS } from '@nessie/schemas'
import {
  AGENT_PACKAGE_FORMAT,
  AgentPackageSchema,
  agentPackageProblems,
  type AgentPackage,
} from '@nessie/schemas/agent-packages'

import {
  AgentPackageError,
  agentPackageDigest,
  agentPackageFiles,
  agentPackageFromFiles,
  agentPackageParts,
  builtInAgentPackages,
  checkedTextPath,
  findBuiltInAgentPackage,
  packageMemberMarker,
  packageCarriedSkillSlugs,
  packageNameCandidates,
  packageSkillSlugs,
  parsePortraitPath,
  portraitPath,
  skillFiles,
  skillsFromFiles,
} from '../src/agent-templates/index.js'
import { afterImportNote, installNote, withTriggerSections } from '../src/agent-templates/export-notes.js'
import { packageToolPolicy } from '../src/agent-templates/install-content.js'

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

test('a package applies category limits and app selections independently', async () => {
  const row = (toolId: string, requiresExplicitGrant = false) => ({
    id: 'app-' + toolId, metadata: { requiresExplicitGrant }, mcpInstance: { catalogEntry: { slug: 'desk' } },
    scopeKey: 'team:desk', toolId,
  })
  const prisma = {
    toolRegistryEntry: { findMany: async () => [row('read'), row('send'), row('approve', true)] },
  } as unknown as PrismaClient
  const place = { organizationId: 'org', teamId: 'team' }
  const apps = [{ catalogueKey: 'desk', name: 'Desk', toolIds: ['read', 'approve'] }]
  const member = agent('finder')
  const limited = await packageToolPolicy(prisma, place, { ...member, apps, toolCategories: ['web'] })
  assert.ok(limited)
  assert.equal(limited['web_search'], undefined)
  assert.equal(limited['delegate'], false)
  assert.equal(limited['app-read'], undefined)
  assert.equal(limited['app-send'], false)
  assert.equal(limited['app-approve'], undefined)
  assert.ok(Object.values(limited).every((enabled) => !enabled))
  const empty = await packageToolPolicy(prisma, place, { ...member, apps: [], toolCategories: [] })
  assert.equal(empty?.['web_search'], false)
  assert.equal(empty?.['app-read'], false)
  assert.deepEqual(await packageToolPolicy(prisma, place, { ...member, apps }), { 'app-send': false })
  assert.deepEqual(await packageToolPolicy(prisma, place, {
    ...member, apps, tools: { off: ['web_search'], on: [] },
  }), { 'app-send': false, web_search: false })
  assert.equal(await packageToolPolicy(prisma, place, member), undefined)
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
  assert.match(refusal([...entries, ['agents/lead/extra.md', 'Also do this.']]), /does not belong to anything/u)
  assert.match(refusal([...entries, ['notes.txt', 'hello']]), /does not belong to anything/u)
  assert.match(refusal(entries.map(([path, body]) => (path === 'package.json' ? [path, '{ nope'] : [path, body]))),
    /not valid JSON/u)
  const inline = JSON.parse(manifest) as { agents: Array<Record<string, unknown>> }
  inline.agents[0]!.instructions = 'Hidden here.'
  assert.match(refusal(entries.map(([path, body]) => (path === 'package.json'
    ? [path, JSON.stringify(inline)] : [path, body]))), /in its Markdown files/u)
})

test('the safety check is given every text, and any edit is a different digest', () => {
  const pkg = salesTeam()
  const parts = agentPackageParts(pkg)
  assert.ok(parts.every((part) => part.snapshot.subjectKind === 'agent_package'))
  assert.deepEqual(parts.map((part) => part.id), [
    'team', 'agents/lead/settings', 'agents/lead/texts-1', 'agents/researcher/settings', 'agents/researcher/texts-1',
    'agents/writer/settings', 'agents/writer/texts-1', 'agents/checker/settings', 'agents/checker/texts-1',
  ])
  assert.deepEqual(parts.flatMap((part) => part.snapshot.documents.map((document) => document.path)).sort(), [
    'agents/checker/AGENTS.md', 'agents/lead/AGENTS.md', 'agents/researcher/AGENTS.md',
    'agents/writer/AGENTS.md', 'agents/writer/personality.md',
  ])
  const evidence = JSON.stringify(parts.map((part) => part.snapshot.metadata))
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

const fullPackage = (): AgentPackage => {
  const pkg = salesTeam()
  return AgentPackageSchema.parse({
    ...pkg,
    afterImport: 'Go through the schedules with the person.',
    agents: pkg.agents.map(({ pageSkills: _pages, skill: _skill, ...agent }, index) => (index === 0 ? {
      ...agent,
      checklists: [
        { description: 'Every Monday.', name: 'Weekly review', steps: [{ instructions: 'Collect the week.', title: 'Collect' }] },
        { name: 'Weekly Review!', steps: [{ instructions: '', title: 'Close' }] },
      ],
      documents: [{ body: '# Pricing\n\nList prices only.', path: 'Knowledge/Pricing.md', role: 'knowledge', title: 'Pricing' }],
      settings: { effort: 'high', runLimits: { maxToolCalls: 40 } },
      skillPolicy: { mode: 'selected_only', selections: [
        { loadMode: 'always', slug: 'sales-method' }, { loadMode: 'available', slug: 'pricing-notes' },
        { loadMode: 'excluded', slug: 'old-method' },
      ] },
      thinking: 'deep',
      tools: { off: ['web_search'], on: [] },
    } : { ...agent, ...(_skill ? { skill: _skill } : {}), ...(_pages ? { pageSkills: _pages } : {}) })),
    install: 'Connect the CRM under Apps.',
  })
}

test('a full package reads back from its files exactly, with every text in a file of its own', () => {
  const pkg = fullPackage()
  const files = agentPackageFiles(pkg)
  const paths = files.map((file) => file.path)
  for (const path of ['INSTALL.md', 'IMPORT.md', 'agents/lead/documents/Knowledge/Pricing.md',
    'agents/lead/checklists/weekly-review.md', 'agents/lead/checklists/weekly-review-2.md']) {
    assert.ok(paths.includes(path), path)
  }
  const manifest = files.find((file) => file.path === 'package.json')!.body
  for (const text of ['List prices only', 'Collect the week', 'Connect the CRM', 'Go through the schedules']) {
    assert.equal(manifest.includes(text), false, `${text} is in its file, not in the manifest`)
  }
  assert.deepEqual(agentPackageFromFiles(new Map(files.map((file) => [file.path, file.body]))), pkg)

  const without = new Map(files.map((file) => [file.path, file.body]))
  without.delete('agents/lead/documents/Knowledge/Pricing.md')
  assert.throws(() => agentPackageFromFiles(without), (error: unknown) => error instanceof AgentPackageError
    && error.problems.some((problem) => problem.includes('Pricing.md is missing')))
  const broken = new Map(files.map((file) => [file.path, file.body]))
  broken.set('agents/lead/checklists/weekly-review.md', 'no heading here')
  assert.throws(() => agentPackageFromFiles(broken), (error: unknown) => error instanceof AgentPackageError
    && error.problems.some((problem) => problem.includes('is not a checklist')))
  assert.match(agentPackageProblems({ ...pkg, agents: pkg.agents.map((agent, index) => (index === 0
    ? { ...agent, toolCategories: ['web'] } : agent)) }).join(' '), /lists its tools twice/u)
})

test('a package too large for one check is checked in parts that each fit, and a long text in pieces', () => {
  const pkg = fullPackage()
  const long = Array.from({ length: 900 }, (_value, index) => `Line ${index} of a long guide to the product.`).join('\n')
  pkg.agents[0]!.documents = [
    ...Array.from({ length: 12 }, (_value, index) => ({
      body: `Note ${index}. ${'Short text about one product. '.repeat(120)}`, path: `Notes/Note ${index}.md`,
      role: 'knowledge' as const, title: `Note ${index}`,
    })),
    { body: long, path: 'Guide.md', role: 'knowledge' as const, title: 'Guide' },
  ]
  const parts = agentPackageParts(AgentPackageSchema.parse(pkg))
  const leadTexts = parts.filter((part) => part.id.startsWith('agents/lead/texts-'))
  assert.ok(leadTexts.length > 1, 'more text than one request holds is more than one part')
  // Every part is a subject the checker reads whole: none answers as oversized.
  for (const part of parts) assert.ok(JSON.stringify(part.snapshot).length < 22_000, part.id)
  const pieces = leadTexts.flatMap((part) => part.snapshot.documents.map((document) => document.path))
    .filter((path) => checkedTextPath(path) === 'agents/lead/documents/Guide.md')
  assert.ok(pieces.length > 1 && new Set(pieces).size === pieces.length, 'the long guide is read in pieces')
  const whole = leadTexts.flatMap((part) => part.snapshot.documents)
    .filter((document) => checkedTextPath(document.path) === 'agents/lead/documents/Guide.md')
  assert.ok(whole[0]!.body.startsWith('Line 0 ') && whole.at(-1)!.body.endsWith('product.'), 'from its first line to its last')
  assert.equal(agentPackageParts(AgentPackageSchema.parse(pkg)).map((part) => part.id).join(), parts.map((part) => part.id).join())
})

test('skills and pictures travel beside the package, and the notes say what an export had', () => {
  const pkg = fullPackage()
  assert.deepEqual(packageSkillSlugs(pkg), ['sales-method'], 'only what an agent reads at every start holds up a hire')
  assert.deepEqual(packageCarriedSkillSlugs(pkg), ['sales-method', 'pricing-notes'])
  const skill = { category: 'Sales', description: 'How to sell.', documents: [
    { body: '# Method', path: 'SKILL.md' }, { body: 'Pages.', path: 'pages/One.md' },
  ], name: 'Sales method', slug: 'sales-method' }
  const files = new Map(skillFiles(skill).map((file) => [file.path, file.body]))
  assert.deepEqual([...files.keys()], ['skills/sales-method/skill.json', 'skills/sales-method/SKILL.md',
    'skills/sales-method/pages/One.md'])
  assert.deepEqual(skillsFromFiles(files), [skill])
  files.delete('skills/sales-method/SKILL.md')
  assert.throws(() => skillsFromFiles(files), AgentPackageError)

  assert.equal(portraitPath('lead', 'own', 'image/png'), 'agents/lead/portrait/own.png')
  assert.deepEqual(parsePortraitPath('agents/lead/portrait/retro-helpers.jpeg'),
    { agentId: 'lead', mime: 'image/jpeg', style: 'retro-helpers' })
  assert.equal(parsePortraitPath('agents/lead/portrait/unknown-style.png'), null)

  const facts = [{
    apps: [{ catalogueKey: 'hubspot', name: 'HubSpot', toolIds: ['a', 'b'] }], clientsChannels: 0, memoryEnabled: true,
    name: 'Sales lead', needs: ['mailbox' as const], ownModel: false,
    triggers: [
      { checklist: 'Weekly review', description: null, kind: 'schedule' as const, name: 'Monday review',
        prompt: 'Review the week.', timing: { cron: '0 9 * * 1', timezone: 'Europe/Prague' }, type: 'scheduled' },
      { checklist: null, description: 'Board watch', kind: 'other' as const, name: 'New tickets', prompt: null,
        timing: null, type: 'ticket_changed' },
    ],
  }]
  const install = installNote('Sales lead', facts)!
  for (const text of ['Connect **HubSpot**', 'email address of its own', 'kept memories']) assert.ok(install.includes(text), text)
  const after = afterImportNote('Sales lead', facts, true)!
  for (const text of ['`0 9 * * 1` in Europe/Prague', 'It runs the checklist "Weekly review"', '> Review the week.',
    'only after the person has agreed', 'When a ticket changed']) assert.ok(after.includes(text), text)
  // A lead's own note gets the schedules the agents have now, unless it already lists its own.
  assert.match(withTriggerSections('Say hello first.', facts), /^Say hello first\.\n\n## Schedules\n\n### Sales lead: Monday review/u)
  assert.equal(withTriggerSections('Say hello.\n\n## Schedules\n\nNone yet.', facts), 'Say hello.\n\n## Schedules\n\nNone yet.')
  assert.equal(installNote('Lead', [{ ...facts[0]!, apps: [], memoryEnabled: false, needs: [] }]), null)
  assert.equal(afterImportNote('Lead', [{ ...facts[0]!, triggers: [] }], false), null)
})
