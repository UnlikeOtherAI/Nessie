import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { Prisma } from '@prisma/client'
import { createUoaOrgMeRequestScope, resolveLiveEntitlements } from '@nessie/runtime'
import Fastify from 'fastify'

import { registerDeepWaterArtifactRoutes,
  type DeepWaterArtifactRouteDeps } from '../src/routes/integrations/deep-water-artifacts.js'
import { attachRequestUoaRead, retireRequestUoaRead } from '../src/services/request-uoa-read.js'
import { RUNS, open, withBriefApi, type BriefApiFixture } from './deepwater-research-runs-fixture.js'

const replay = (fixture: BriefApiFixture, actionId: string) => open(fixture, { actionId })

// Force the pre-transaction lookup to miss an already committed winner. The
// transaction still reads the real database and must return that row, without
// dispatching a second job or disclosing its now-inaccessible source.
const missOpeningLookup = (fixture: BriefApiFixture, actionId: string) => {
  const delegate = fixture.prisma.productIntegrationRun
  const original = delegate.findFirst
  const findFirst = original.bind(delegate)
  let missed = false
  // Prisma exposes delegate methods through a proxy, not data descriptors that
  // node:test's mock.method can replace. Restore this fixture-only override below.
  delegate.findFirst = (async (args: Prisma.ProductIntegrationRunFindFirstArgs) => {
    if (!missed && args.where?.originToolCallId === actionId) {
      missed = true
      return null
    }
    return findFirst(args)
  }) as typeof original
  return { restore: () => { delegate.findFirst = original }, missed: () => missed }
}

for (const transactional of [false, true]) {
  withBriefApi(`opening ${transactional ? 'transactional winner' : 'replay'} checks stored source rights`, async fixture => {
    await fixture.prisma.channel.update({ where: { id: fixture.ids.channel }, data: { visibility: 'private' } })
    await fixture.prisma.channelMember.create({
      data: { channelId: fixture.ids.channel, userId: fixture.ids.requester },
    })
    const { actionId, runId, response } = await open(fixture)
    assert.equal(response.statusCode, 202)
    await fixture.prisma.channelMember.deleteMany({ where: { channelId: fixture.ids.channel } })
    // Retrying from a different public room cannot authorize the saved private origin.
    const channel = await fixture.prisma.channel.create({ data: {
      organizationId: fixture.ids.organization, projectId: fixture.ids.project, teamId: fixture.ids.team,
      label: 'Other origin', slug: randomUUID(), visibility: 'public',
    } })
    const thread = await fixture.prisma.thread.create({ data: { channelId: channel.id } })
    const lookup = transactional ? missOpeningLookup(fixture, actionId) : null
    try {
      const refused = await open(fixture, { actionId,
        origin: { kind: 'thread', channelId: channel.id, threadId: thread.id } })
      assert.equal(refused.response.statusCode, 404)
      assert.equal(refused.response.body.error?.code, 'DEEP_WATER_RESEARCH_NOT_FOUND')
      assert.equal(refused.response.body.data, undefined)
      if (lookup) assert.equal(lookup.missed(), true)
      assert.equal((await fixture.briefJobs(runId)).length, 1)
      assert.equal(await fixture.prisma.productIntegrationRun.count({
        where: { organizationId: fixture.ids.organization } }), 1)
    } finally { lookup?.restore() }
  })

  withBriefApi(`opening ${transactional ? 'transactional winner' : 'replay'} stays in the selected team`, async fixture => {
    const { actionId, runId, response } = await open(fixture)
    assert.equal(response.statusCode, 202)
    const other = await fixture.prisma.team.create({ data: { name: 'Sibling', projectId: fixture.ids.project } })
    await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: { teamId: other.id } })
    const lookup = transactional ? missOpeningLookup(fixture, actionId) : null
    try {
      const refused = await replay(fixture, actionId)
      assert.equal(refused.response.statusCode, 404)
      assert.equal(refused.response.body.error?.code, 'DEEP_WATER_RESEARCH_NOT_FOUND')
      if (lookup) assert.equal(lookup.missed(), true)
      assert.equal((await fixture.briefJobs(runId)).length, 1)
    } finally { lookup?.restore() }
  })
}

withBriefApi('an authorized transactional opening replay returns the winner without redispatch', async fixture => {
  const { actionId, runId } = await open(fixture)
  const published = fixture.published.length
  const lookup = missOpeningLookup(fixture, actionId)
  try {
    const result = await replay(fixture, actionId)
    assert.equal(lookup.missed(), true)
    assert.equal(result.response.statusCode, 200)
    assert.equal(result.runId, runId)
    assert.equal((await fixture.briefJobs(runId)).length, 1)
    assert.equal(fixture.published.length, published)
  } finally { lookup.restore() }
})

withBriefApi('brief and run IDs do not bypass the selected team for requester or room readers', async fixture => {
  const { runId, response } = await open(fixture)
  assert.equal(response.statusCode, 202)
  const other = await fixture.prisma.team.create({ data: { name: 'Sibling', projectId: fixture.ids.project } })
  for (const launched of [false, true]) {
    await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: {
      teamId: other.id, ...(launched ? { status: 'running', launchedAt: new Date() } : {}),
    } })
    for (const person of ['requester', 'colleague'] as const) {
      fixture.actAs(person)
      for (const suffix of ['', '/brief']) {
        const hidden = await fixture.request('GET', `${RUNS}/${runId}${suffix}`)
        assert.equal(hidden.statusCode, 404)
        assert.equal(hidden.body.error?.code, 'DEEP_WATER_RESEARCH_NOT_FOUND')
      }
    }
  }
  fixture.actAs('requester')
  await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: { teamId: fixture.ids.team } })
  assert.equal((await fixture.request('GET', `${RUNS}/${runId}`)).statusCode, 200)
})

withBriefApi('artifact reads carry original custody, request read scope and assurance resolver', async fixture => {
  const { runId, response } = await open(fixture)
  assert.equal(response.statusCode, 202)
  const file = await fixture.prisma.attachment.create({ data: {
    organizationId: fixture.ids.organization, kind: 'file', mime: 'text/markdown',
    filename: 'report.md', sizeBytes: 8n, storageKey: `test/deep-water/${randomUUID()}`,
  } })
  await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: {
    status: 'completed', launchedAt: new Date(), deliveredAt: new Date(), reportKind: 'full',
    reportFileId: file.id, sourcesFileId: file.id,
  } })
  let actor = await fixture.context('requester')
  let scope = createUoaOrgMeRequestScope()
  attachRequestUoaRead(actor, scope)
  let reads = 0
  let entitlementReads = 0
  const app = Fastify()
  registerDeepWaterArtifactRoutes(app, {
    prisma: fixture.prisma,
    uoaAssuranceResolver: fixture.authority.resolver,
    requireActorContext: () => actor,
    requireUserActor: () => true,
    resolveLiveEntitlements: (...[prisma, input, deps]: Parameters<typeof resolveLiveEntitlements>) => {
      entitlementReads++
      assert.equal(input.uoaReadScope, scope)
      assert.equal(input.uoaIdentity, actor.actionContext.uoaIdentity)
      assert.equal(deps?.assuranceResolver, fixture.authority.resolver)
      return resolveLiveEntitlements(prisma, input, deps)
    },
    fileService: {
      openStream: async () => { reads++; return { stream: Readable.from([Buffer.from('# Report')]) } },
      openDownload: async () => { reads++; throw new Error('denied downloads must not open bytes') },
    },
  } as unknown as DeepWaterArtifactRouteDeps)
  try {
    const copy = await app.inject({ method: 'GET', url: `${RUNS}/${runId}/artifacts/report` })
    assert.equal(copy.statusCode, 200, copy.body)
    assert.equal(copy.json().data.markdown, '# Report')
    assert.equal(reads, 1)
    assert.equal(entitlementReads, 1)

    const denyArtifacts = async () => {
      for (const artifact of ['report', 'report.md', 'sources.csv']) {
        const result = await app.inject({ method: 'GET', url: `${RUNS}/${runId}/artifacts/${artifact}` })
        assert.equal(result.statusCode, 404, result.body)
        assert.equal(result.json().error.code, 'DEEP_WATER_RESEARCH_NOT_FOUND')
      }
      assert.equal(reads, 1, 'refusal happens before storage access')
    }
    const other = await fixture.prisma.team.create({ data: { name: 'Sibling', projectId: fixture.ids.project } })
    await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: { teamId: other.id } })
    await denyArtifacts()
    assert.equal(entitlementReads, 1, 'sibling-team rows are refused before any UOA read')
    await fixture.prisma.productIntegrationRun.update({ where: { id: runId }, data: { teamId: fixture.ids.team } })

    retireRequestUoaRead(actor)
    scope = createUoaOrgMeRequestScope()
    attachRequestUoaRead(actor, scope)
    fixture.authority.setUnavailable(true)
    await denyArtifacts()
    fixture.authority.setUnavailable(false)

    // Serializing the admitted actor loses its receipt, even with the same identity fields.
    retireRequestUoaRead(actor)
    actor = JSON.parse(JSON.stringify(actor)) as typeof actor
    scope = createUoaOrgMeRequestScope()
    attachRequestUoaRead(actor, scope)
    await denyArtifacts()

    retireRequestUoaRead(actor)
    actor = await fixture.context('requester')
    scope = createUoaOrgMeRequestScope()
    attachRequestUoaRead(actor, scope)
    await fixture.prisma.uoaAssuranceCredential.update({
      where: { id: actor.actionContext.uoaIdentity!.assuranceCredentialId! }, data: { revokedAt: new Date() },
    })
    await denyArtifacts()
  } finally {
    retireRequestUoaRead(actor)
    await app.close()
  }
})
