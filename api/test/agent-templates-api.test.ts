import assert from 'node:assert/strict'
import test from 'node:test'

import AdmZip from 'adm-zip'
import { AGENT_PACKAGE_FORMAT, AgentPackageSchema, type AgentPackage } from '@nessie/schemas/agent-packages'
import { AgentPackageError, findBuiltInAgentPackage } from '@nessie/team-admin'

import { agentStoreTestDeps, withPublisher } from '../../packages/team-admin/test/agent-store-db-fixture.js'
import { McpScopeError } from '../src/mcp/scopes.js'
import { nessieMcpTools } from '../src/mcp/server.js'
import { exportAgentPackageZip, importAgentPackageZip } from '../src/services/agent-package-archive.js'

/**
 * Agent templates at the API's own edges (docs/standards/agent-templates.md):
 * a package as a ZIP, read without ever trusting the archive, and the tools a
 * connected program gets, which save a working copy and never publish one.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const agent = (id: string, name: string) => ({
  id, instructions: `You are the ${name}.\n\nDo one job and report back.`, name, personality: '', role: `${name} work`,
})
const desk = (key = 'help-desk'): AgentPackage => AgentPackageSchema.parse({
  agents: [agent('desk', `Help desk ${key}`), { ...agent('finder', `Finder ${key}`), personality: 'Brief.' }],
  format: AGENT_PACKAGE_FORMAT,
  interface: 'work',
  key,
  lead: 'desk',
  minimumAge: null,
  offeredTo: 'everyone',
  placement: 'store',
  summary: 'Answers support questions.',
  team: [{ from: 'desk', purpose: 'Hand it a question. It returns an answer.', to: 'finder' }],
})

const archiveOf = (pkg: AgentPackage) => ({ package: pkg, portraits: [], skills: [] })

const problemsOf = (bytes: Buffer): string => {
  try {
    importAgentPackageZip(bytes)
    return ''
  } catch (error) {
    assert.ok(error instanceof AgentPackageError, String(error))
    return error.problems.join(' | ')
  }
}

test('a package survives the ZIP and back, however a desktop zipped it', () => {
  const pkg = desk()
  const bytes = exportAgentPackageZip(archiveOf(pkg))
  const names = new AdmZip(bytes).getEntries().map((entry) => entry.entryName).sort()
  assert.deepEqual(names, ['README.md', 'agents/desk/AGENTS.md', 'agents/finder/AGENTS.md',
    'agents/finder/personality.md', 'package.json'])
  assert.deepEqual(importAgentPackageZip(bytes), archiveOf(pkg))

  // Compressing the folder puts every file inside it; a Mac adds its own clutter beside them.
  const wrapped = new AdmZip()
  for (const entry of new AdmZip(bytes).getEntries()) wrapped.addFile(`help-desk/${entry.entryName}`, entry.getData())
  wrapped.addFile('__MACOSX/help-desk/._package.json', Buffer.from('resource fork'))
  wrapped.addFile('help-desk/.DS_Store', Buffer.from([0, 1, 2]))
  assert.deepEqual(importAgentPackageZip(wrapped.toBuffer()), archiveOf(pkg))

  // What ships with Nessie downloads and uploads unchanged.
  const shipped = findBuiltInAgentPackage('sales-director')!
  assert.deepEqual(importAgentPackageZip(exportAgentPackageZip(archiveOf(shipped))).package, shipped)
})

test('a full package carries its documents, checklists, notes, skill files and pictures through the ZIP', () => {
  const pkg = AgentPackageSchema.parse({
    ...desk(),
    afterImport: 'Go through the schedules with the person.',
    agents: desk().agents.map((agent, index) => (index === 0 ? {
      ...agent,
      checklists: [{ name: 'Morning check', steps: [{ instructions: 'Read what came in overnight.', title: 'Read' }] }],
      documents: [{ body: '# Opening hours\n\nNine to five.', path: 'Knowledge/Opening hours.md', role: 'knowledge',
        title: 'Opening hours' }],
      settings: { effort: 'high' },
      skillPolicy: { mode: 'all_published', selections: [{ loadMode: 'always', slug: 'desk-method' }] },
      tools: { off: ['web_search'], on: [] },
    } : agent)),
    install: 'Connect the support mailbox.',
  })
  const archive = {
    package: pkg,
    portraits: [{ agentId: 'desk', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), mime: 'image/png', style: 'own' as const }],
    skills: [{ category: 'Support', description: 'How the desk answers.',
      documents: [{ body: '# Method', path: 'SKILL.md' }, { body: 'Tone.', path: 'pages/Tone.md' }],
      name: 'Desk method', slug: 'desk-method' }],
  }
  const bytes = exportAgentPackageZip(archive)
  const names = new AdmZip(bytes).getEntries().map((entry) => entry.entryName)
  for (const name of ['INSTALL.md', 'IMPORT.md', 'agents/desk/documents/Knowledge/Opening hours.md',
    'agents/desk/checklists/morning-check.md', 'agents/desk/portrait/own.png', 'skills/desk-method/skill.json',
    'skills/desk-method/SKILL.md', 'skills/desk-method/pages/Tone.md']) {
    assert.ok(names.includes(name), name)
  }
  assert.deepEqual(importAgentPackageZip(bytes), archive)

  // A picture in a style nobody has, or a skill without its SKILL.md, is refused by name.
  const strange = new AdmZip(bytes)
  strange.addFile('agents/desk/portrait/neon.png', Buffer.from([1]))
  assert.match(problemsOf(strange.toBuffer()), /is not a picture a package holds/u)
  const headless = new AdmZip(bytes)
  headless.deleteFile('skills/desk-method/SKILL.md')
  assert.match(problemsOf(headless.toBuffer()), /SKILL\.md/u)
})

test('an archive is read as untrusted bytes, and every refusal says why', () => {
  assert.match(problemsOf(Buffer.from('not a zip at all')), /not a ZIP archive/u)
  assert.match(problemsOf(Buffer.alloc(64 * 1024 * 1024 + 1)), /larger than 64 MiB/u)

  const rebuilt = (change: (archive: AdmZip) => void): Buffer => {
    const archive = new AdmZip(exportAgentPackageZip(archiveOf(desk())))
    change(archive)
    return archive.toBuffer()
  }
  // A file the manifest does not account for is refused, never ignored.
  assert.match(problemsOf(rebuilt((archive) => archive.addFile('agents/desk/more.md', Buffer.from('Also this.')))),
    /does not belong to anything/u)
  assert.match(problemsOf(rebuilt((archive) => archive.addFile('run.sh', Buffer.from('rm -rf /')))),
    /does not belong to anything/u)
  assert.match(problemsOf(rebuilt((archive) => archive.deleteFile('agents/finder/AGENTS.md'))),
    /agents\/finder\/AGENTS\.md is missing/u)
  assert.match(problemsOf(rebuilt((archive) => archive.deleteFile('package.json'))), /has no package\.json/u)
  // Bytes that are not text, and a text longer than an agent's instructions may be.
  assert.match(problemsOf(rebuilt((archive) => {
    archive.deleteFile('agents/desk/AGENTS.md')
    archive.addFile('agents/desk/AGENTS.md', Buffer.from([0xff, 0xfe, 0xfd]))
  })), /not UTF-8 text/u)
  assert.match(problemsOf(rebuilt((archive) => {
    archive.deleteFile('agents/desk/AGENTS.md')
    archive.addFile('agents/desk/AGENTS.md', Buffer.alloc(600_000, 'a'))
  })), /at most/u)
  // A path that would leave the package is not a path a package may hold.
  const escaping = new AdmZip(exportAgentPackageZip(archiveOf(desk())))
  escaping.addFile('agents/desk/x.md', Buffer.from('x'))
  escaping.getEntries().find((entry) => entry.entryName === 'agents/desk/x.md')!.entryName = 'agents/../../x.md'
  assert.match(problemsOf(escaping.toBuffer()), /not a path a package may hold|does not belong to anything/u)
  // A team that loops is refused with the sentence the editor shows.
  const looped = JSON.parse(new AdmZip(exportAgentPackageZip(archiveOf(desk()))).readAsText('package.json')) as {
    team: Array<{ from: string; purpose: string; to: string }>
  }
  looped.team.push({ from: 'finder', purpose: 'Back.', to: 'desk' })
  assert.match(problemsOf(rebuilt((archive) => {
    archive.deleteFile('package.json')
    archive.addFile('package.json', Buffer.from(JSON.stringify(looped)))
  })), /Nobody in the package hands work to the lead/u)
})

const TEMPLATE_TOOLS = ['nessie_agent_template_get', 'nessie_agent_template_write', 'nessie_agent_package_export']

test('template tools check their scope, and none of them publishes', async () => {
  const tools = nessieMcpTools()
  for (const name of TEMPLATE_TOOLS) {
    const tool = tools.find((entry) => entry.name === name)
    assert.ok(tool, `${name} is registered`)
    await assert.rejects(async () => tool.run({ scopes: [] } as never, { action: 'save', key: 'researcher', package: desk() }),
      McpScopeError)
  }
  for (const action of ['save', 'check'] as const) {
    await assert.rejects(async () => tools.find((entry) => entry.name === 'nessie_agent_template_write')!
      .run({ scopes: ['agents_read'] } as never, { action, key: 'researcher', package: desk() }), McpScopeError)
  }
  // Publishing, withdrawing and discarding are a person's presses in the admin.
  assert.deepEqual(tools.map((tool) => tool.name)
    .filter((name) => /^nessie_agent_(template|package)_/u.test(name)).sort(),
    [...TEMPLATE_TOOLS].sort())
})

dbTest('a program reads templates and saves a working copy as a platform superuser, and only as one', async () => {
  await withPublisher('mcp-templates', async (prisma, seed) => {
    const key = `mcp-desk-${seed.organization.id.slice(0, 8)}`
    const tools = nessieMcpTools()
    const store = agentStoreTestDeps(prisma)
    const call = async (name: string, args: Record<string, unknown>) => tools.find((tool) => tool.name === name)!.run({
      actorContext: seed.actor(seed.owner.id, 'member', seed.teamA.id), fileService: store.deps.files, prisma,
      scopes: ['agents_read', 'agents_write'],
    } as never, args) as Promise<Record<string, any>>
    try {
      // Both permissions, and still refused: the person is not a platform superuser.
      assert.equal((await call('nessie_agent_template_get', {})).code, 'SUPERUSER_REQUIRED')
      assert.equal((await call('nessie_agent_template_write', { action: 'save', package: desk(key) })).code, 'SUPERUSER_REQUIRED')
      assert.equal(await prisma.agentTemplate.count({ where: { key } }), 0)

      await prisma.user.update({ data: { superAdmin: true }, where: { id: seed.owner.id } })
      const listed = await call('nessie_agent_template_get', {})
      assert.ok(listed.templates.some((template: { key: string }) => template.key === 'sales-director'))
      const shipped = await call('nessie_agent_template_get', { key: 'researcher' })
      assert.deepEqual({ offered: shipped.offeredToTeams, origin: shipped.origin, lead: shipped.package.lead },
        { lead: 'researcher', offered: 'shipped', origin: 'built_in' })

      // Saving stores a working copy and starts its check; nothing is offered to a team.
      const saved = await call('nessie_agent_template_write', { action: 'save', package: desk(key) })
      assert.deepEqual({ offered: saved.offeredToTeams, origin: saved.origin, check: saved.safetyCheck?.state },
        { check: 'pending', offered: 'none', origin: 'added' })
      const read = await call('nessie_agent_template_get', { key })
      assert.deepEqual(read.package, desk(key))
      assert.equal(read.hasUnpublishedChanges, true)
      // What is wrong with a package comes back as reasons, not as a thrown error.
      const invalid = await call('nessie_agent_template_write', { action: 'save', package: { ...desk(key), lead: 'nobody' } })
      assert.equal(invalid.code, 'AGENT_PACKAGE_INVALID')
      assert.match(invalid.problems.join(' '), /is not one of the agents/u)
      assert.equal((await call('nessie_agent_template_write', { action: 'check', key: 'researcher' })).code, 'AGENT_TEMPLATE_NOT_CHANGED')
    } finally {
      const rows = await prisma.agentTemplate.findMany({ select: { id: true }, where: { key } })
      const ids = rows.map((row) => row.id)
      const reviews = await prisma.catalogContentReview.findMany({ select: { id: true }, where: { subjectId: { in: ids } } })
      for (const review of reviews) {
        await prisma.queueJob.deleteMany({ where: { payload: { equals: review.id, path: ['reviewId'] } } })
      }
      await prisma.catalogContentReview.deleteMany({ where: { subjectId: { in: ids } } })
      await prisma.catalogCurationAudit.deleteMany({ where: { subjectId: { in: ids } } })
      await prisma.agentTemplate.deleteMany({ where: { id: { in: ids } } })
      await store.cleanup()
    }
  })
})
