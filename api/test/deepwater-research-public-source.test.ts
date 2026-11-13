import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import Fastify from 'fastify'
import { personalAssistantHomeKey } from '@nessie/schemas'
import { registerDeepWaterArtifactRoutes,
  type DeepWaterArtifactRouteDeps } from '../src/routes/integrations/deep-water-artifacts.js'
import { RUNS, open, withBriefApi } from './deepwater-research-runs-fixture.js'

withBriefApi('PA research keeps public nonmember project sources reachable through list, card, brief and artifacts', async f => {
  const source = await f.prisma.project.create({ data: {
    organizationId: f.ids.organization, teamId: f.ids.team, name: 'Readable source', visibility: 'public',
  } })
  assert.equal(await f.prisma.projectMember.count({ where: { projectId: source.id, userId: f.ids.requester } }), 0)
  const channel = await f.prisma.channel.create({ data: {
    organizationId: f.ids.organization, teamId: f.ids.team, projectId: f.ids.project,
    label: 'Personal Assistant', slug: randomUUID(), type: 'dm', visibility: 'private',
    systemChannelType: 'personal_assistant',
    dmKey: personalAssistantHomeKey({
      organizationId: f.ids.organization, teamId: f.ids.team, userId: f.ids.requester,
    }),
    members: { create: [{ userId: f.ids.requester }] },
  } })
  const thread = await f.prisma.thread.create({ data: { channelId: channel.id } })
  const { runId } = await open(f)
  const file = await f.prisma.attachment.create({ data: {
    organizationId: f.ids.organization, kind: 'file', mime: 'text/markdown',
    filename: 'report.md', sizeBytes: 8n, storageKey: `test/${randomUUID()}`,
  } })
  await f.prisma.productIntegrationRun.update({ where: { id: runId }, data: {
    channelId: channel.id, threadId: thread.id, sourceScopes: [{ scopeType: 'project', scopeId: source.id }],
    reportFileId: file.id, sourcesFileId: file.id, reportKind: 'full',
    status: 'completed', launchedAt: new Date(), deliveredAt: new Date(),
  } })
  let actor = await f.context('requester'), bytesRead = 0
  const app = Fastify()
  registerDeepWaterArtifactRoutes(app, {
    prisma: f.prisma, uoaAssuranceResolver: f.authority.resolver,
    requireActorContext: () => actor, requireUserActor: () => true,
    fileService: { openStream: async () => { bytesRead++; return { stream: Readable.from([Buffer.from('# Report')]) } } },
  } as unknown as DeepWaterArtifactRouteDeps)
  try {
    const reads = async (visible: boolean) => {
      const list = await f.request('GET', RUNS)
      assert.equal(list.statusCode, 200)
      assert.equal((list.body.data?.items as Array<{ id: string }>).some(row => row.id === runId), visible)
      for (const suffix of ['', '/brief']) {
        const response = await f.request('GET', `${RUNS}/${runId}${suffix}`)
        assert.equal(response.statusCode, visible ? 200 : 404)
        if (visible) assert.ok(response.body.data)
      }
      actor = await f.context('requester')
      const before = bytesRead
      const copy = await app.inject({ method: 'GET', url: `${RUNS}/${runId}/artifacts/report` })
      assert.equal(copy.statusCode, visible ? 200 : 404, copy.body)
      assert.equal(bytesRead, before + (visible ? 1 : 0))
      if (visible) assert.equal(copy.json().data.markdown, '# Report')
    }
    await reads(true)
    // Product access revocation must be observed even though UOA custody remains valid.
    await f.prisma.project.update({ where: { id: source.id }, data: { visibility: 'protected' } })
    await reads(false)
    await f.prisma.project.update({ where: { id: source.id }, data: { visibility: 'public' } })
    await reads(true)
    const sibling = await f.prisma.team.create({ data: { name: 'Sibling', projectId: f.ids.project } })
    await f.prisma.project.update({ where: { id: source.id }, data: { teamId: sibling.id } })
    await reads(false)
    await f.prisma.project.update({ where: { id: source.id }, data: { teamId: f.ids.team } })
    await f.prisma.productIntegrationRun.update({ where: { id: runId }, data: { teamId: sibling.id } })
    await reads(false)
  } finally { await app.close() }
})
