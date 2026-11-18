import assert from 'node:assert/strict'
import test from 'node:test'

import AdmZip from 'adm-zip'
import { AGENT_PACKAGE_FORMAT, AgentPackageSchema, type AgentPackage } from '@nessie/schemas'
import { AgentPackageError, findBuiltInAgentPackage } from '@nessie/team-admin'

import { withPublisher } from '../../packages/team-admin/test/agent-store-db-fixture.js'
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
  const bytes = exportAgentPackageZip(pkg)
  const names = new AdmZip(bytes).getEntries().map((entry) => entry.entryName).sort()
  assert.deepEqual(names, ['README.md', 'agents/desk/AGENTS.md', 'agents/finder/AGENTS.md',
    'agents/finder/personality.md', 'package.json'])
  assert.deepEqual(importAgentPackageZip(bytes), pkg)

  // Compressing the folder puts every file inside it; a Mac adds its own clutter beside them.
  const wrapped = new AdmZip()
  for (const entry of new AdmZip(bytes).getEntries()) wrapped.addFile(`help-desk/${entry.entryName}`, entry.getData())
  wrapped.addFile('__MACOSX/help-desk/._package.json', Buffer.from('resource fork'))
  wrapped.addFile('help-desk/.DS_Store', Buffer.from([0, 1, 2]))
  assert.deepEqual(importAgentPackageZip(wrapped.toBuffer()), pkg)

  // What ships with Nessie downloads and uploads unchanged.
  const shipped = findBuiltInAgentPackage('sales-director')!
  assert.deepEqual(importAgentPackageZip(exportAgentPackageZip(shipped)), shipped)
})

test('an archive is read as untrusted bytes, and every refusal says why', () => {
  assert.match(problemsOf(Buffer.from('not a zip at all')), /not a ZIP archive/u)
  assert.match(problemsOf(Buffer.alloc(4 * 1024 * 1024 + 1)), /larger than 4 MiB/u)

  const rebuilt = (change: (archive: AdmZip) => void): Buffer => {
    const archive = new AdmZip(exportAgentPackageZip(desk()))
    change(archive)
    return archive.toBuffer()
  }
  // A file the manifest does not account for is refused, never ignored.
  assert.match(problemsOf(rebuilt((archive) => archive.addFile('agents/desk/more.md', Buffer.from('Also this.')))),
    /does not belong to any agent/u)
  assert.match(problemsOf(rebuilt((archive) => archive.addFile('run.sh', Buffer.from('rm -rf /')))),
    /does not belong to any agent/u)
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
    archive.addFile('agents/desk/AGENTS.md', Buffer.alloc(200_000, 'a'))
  })), /at most/u)
  // A path that would leave the package is not a path a package may hold.
  const escaping = new AdmZip(exportAgentPackageZip(desk()))
  escaping.addFile('agents/desk/x.md', Buffer.from('x'))
  escaping.getEntries().find((entry) => entry.entryName === 'agents/desk/x.md')!.entryName = 'agents/../../x.md'
  assert.match(problemsOf(escaping.toBuffer()), /not a path a package may hold|does not belong to any agent/u)
  // A team that loops is refused with the sentence the editor shows.
  const looped = JSON.parse(new AdmZip(exportAgentPackageZip(desk())).readAsText('package.json')) as {
    team: Array<{ from: string; purpose: string; to: string }>
  }
  looped.team.push({ from: 'finder', purpose: 'Back.', to: 'desk' })
  assert.match(problemsOf(rebuilt((archive) => {
    archive.deleteFile('package.json')
    archive.addFile('package.json', Buffer.from(JSON.stringify(looped)))
  })), /Nobody in the package hands work to the lead/u)
})

const TEMPLATE_TOOLS = ['nessie_agent_template_list', 'nessie_agent_template_get', 'nessie_agent_template_save',
  'nessie_agent_template_check']

test('template tools check their scope, and none of them publishes', async () => {
  const tools = nessieMcpTools()
  for (const name of TEMPLATE_TOOLS) {
    const tool = tools.find((entry) => entry.name === name)
    assert.ok(tool, `${name} is registered`)
    await assert.rejects(async () => tool.run({ scopes: [] } as never, { key: 'researcher', package: desk() }),
      McpScopeError)
  }
  for (const name of ['nessie_agent_template_save', 'nessie_agent_template_check']) {
    await assert.rejects(async () => tools.find((entry) => entry.name === name)!
      .run({ scopes: ['agents_read'] } as never, { key: 'researcher', package: desk() }), McpScopeError)
  }
  // Publishing, withdrawing and discarding are a person's presses in the admin.
  assert.deepEqual(tools.map((tool) => tool.name).filter((name) => name.startsWith('nessie_agent_template_')).sort(),
    [...TEMPLATE_TOOLS].sort())
})

dbTest('a program reads templates and saves a working copy as a platform superuser, and only as one', async () => {
  await withPublisher('mcp-templates', async (prisma, seed) => {
    const key = `mcp-desk-${seed.organization.id.slice(0, 8)}`
    const tools = nessieMcpTools()
    const call = async (name: string, args: Record<string, unknown>) => tools.find((tool) => tool.name === name)!.run({
      actorContext: seed.actor(seed.owner.id, 'member', seed.teamA.id), prisma,
      scopes: ['agents_read', 'agents_write'],
    } as never, args) as Promise<Record<string, any>>
    try {
      // Both permissions, and still refused: the person is not a platform superuser.
      assert.equal((await call('nessie_agent_template_list', {})).code, 'SUPERUSER_REQUIRED')
      assert.equal((await call('nessie_agent_template_save', { package: desk(key) })).code, 'SUPERUSER_REQUIRED')
      assert.equal(await prisma.agentTemplate.count({ where: { key } }), 0)

      await prisma.user.update({ data: { superAdmin: true }, where: { id: seed.owner.id } })
      const listed = await call('nessie_agent_template_list', {})
      assert.ok(listed.templates.some((template: { key: string }) => template.key === 'sales-director'))
      const shipped = await call('nessie_agent_template_get', { key: 'researcher' })
      assert.deepEqual({ offered: shipped.offeredToTeams, origin: shipped.origin, lead: shipped.package.lead },
        { lead: 'researcher', offered: 'shipped', origin: 'built_in' })

      // Saving stores a working copy and starts its check; nothing is offered to a team.
      const saved = await call('nessie_agent_template_save', { package: desk(key) })
      assert.deepEqual({ offered: saved.offeredToTeams, origin: saved.origin, check: saved.safetyCheck?.state },
        { check: 'pending', offered: 'none', origin: 'added' })
      const read = await call('nessie_agent_template_get', { key })
      assert.deepEqual(read.package, desk(key))
      assert.equal(read.hasUnpublishedChanges, true)
      // What is wrong with a package comes back as reasons, not as a thrown error.
      const invalid = await call('nessie_agent_template_save', { package: { ...desk(key), lead: 'nobody' } })
      assert.equal(invalid.code, 'AGENT_PACKAGE_INVALID')
      assert.match(invalid.problems.join(' '), /is not one of the agents/u)
      assert.equal((await call('nessie_agent_template_check', { key: 'researcher' })).code, 'AGENT_TEMPLATE_NOT_CHANGED')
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
    }
  })
})
