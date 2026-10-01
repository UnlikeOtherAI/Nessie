import assert from 'node:assert/strict'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import type { McpClientManager } from '@nessie/mcp-client'
import { DEEPCRM_CATALOG_ID, readPublicConnectorManifest } from '@nessie/config'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { CONTROLLED_DEEPCRM_APP_KEY, deepCrmProviderFixture } from '../helpers/deepcrm-provider-fixture.js'
import { DEEPCRM_PROVIDER_CASES, DEEPCRM_PROVIDER_CASE_VARIABLE,
  type DeepCrmProviderCase } from '../helpers/deepcrm-provider-cases.js'
import { DEEPCRM_FIXTURE_URL } from '../helpers/public-connector-fixture.js'

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}
const provider = (input: { open?: () => Promise<void>; call?: () => Promise<void>;
  checkHeaders?: (headers: Record<string, string>) => void } = {}) => {
  let opens = 0, calls = 0, closes = 0, closeAll = 0
  const manager = {
    open: async (spec: { transport: string; url: string; headers: Record<string, string>; statelessMcp: boolean }) => {
      opens += 1
      assert.equal(spec.transport, 'http'); assert.equal(spec.statelessMcp, true)
      assert.equal(spec.url, DEEPCRM_FIXTURE_URL)
      assert.equal(spec.headers.Authorization, `Bearer ${CONTROLLED_DEEPCRM_APP_KEY}`)
      assert.ok(spec.headers['X-UOA-Delegation']); assert.ok(spec.headers['X-Nessie-Context'])
      input.checkHeaders?.(spec.headers)
      await input.open?.()
      return 'controlled-original-deepcrm'
    },
    callTool: async (_id: string, tool: string) => {
      calls += 1
      assert.equal(tool, 'mcp_crm_original_fixture')
      await input.call?.()
      return { content: [], structuredContent: {
        record: { id: 'ORIGINAL-PRIVATE-CRM-RESULT-SENTINEL', visibility: 'private' },
      } }
    },
    close: async (id: string) => { assert.equal(id, 'controlled-original-deepcrm'); closes += 1 },
    closeAll: async () => { closeAll += 1 },
  } as unknown as McpClientManager
  return { manager, counts: () => ({ opens, calls, closes, closeAll }) }
}

test('real original worker DeepCRM execution retains private person, Team and first-party source across controlled I/O',
  { timeout: 150_000 }, async (t) => {
    const selected = process.env[DEEPCRM_PROVIDER_CASE_VARIABLE]
    assert.ok(DEEPCRM_PROVIDER_CASES.some((value) => value === selected), 'The complete cohort must select a genuine case.')
    const registered = new Set<DeepCrmProviderCase>()
    let executed = 0
    type Fixture = Awaited<ReturnType<typeof deepCrmProviderFixture>>
    const runCase = (id: DeepCrmProviderCase, name: string, body: (fixture: Fixture) => Promise<void>) => {
      assert.equal(registered.has(id), false)
      registered.add(id)
      if (selected !== id) return Promise.resolve()
      executed += 1
      return t.test(name, async () => {
        // Every case receives its own actual original SID/run/claim. The cohort
        // never refreshes to a successor just because an earlier case was slow.
        const f = await deepCrmProviderFixture()
        let failure: unknown
        try { await body(f) } catch (error) { failure = error }
        try { await f.close() } catch (error) { failure ??= error }
        if (failure) throw failure
      })
    }
    await runCase('private_result', 'the original owner gets actual provider result, exact disclosure and usage', async (f) => {
      // Expire the original outer 30-second scope during real provider I/O.
      // The live original job renews itself; no successor sign-in is issued.
      const io = provider({ checkHeaders: f.assertProviderHeaders, open: async () => { await delay(31_050) } })
      const before = await f.usageCount(), reads = f.keyReads()
      await f.run(async () => {
        const held = await f.prepare(io.manager)
        assert.ok(held.toolset.entries.find((entry) => entry.registryEntryId === f.seeded.row.id)?.deepCrm)
        const result = await held.dispatch()
        assert.equal(result.success, true)
        assert.match(result.output, /ORIGINAL-PRIVATE-CRM-RESULT-SENTINEL/)
        assert.deepEqual(held.sink.list(), [{ scopeType: 'team', scopeId: f.own.teamId },
          { scopeType: 'user', scopeId: f.person.userId }])
      })
      assert.equal(await f.usageCount(), before + 1)
      assert.equal(f.keyReads(), reads + 1)
      assert.deepEqual(io.counts(), { opens: 1, calls: 1, closes: 1, closeAll: 1 })
    })
    await runCase('private_peer', 'an organisation owner cannot read the private agent or adopt its owner run', async (f) => {
      await f.runAs(f.author, async () => {
        assert.equal(await f.db.agent.findUnique({ where: { id: f.seeded.agent.id } }), null)
        assert.equal(await f.db.run.findUnique({ where: { id: f.seeded.run.id } }), null)
      })
    })
    await runCase('sibling_team', 'the same human in a sibling Team cannot consume the private execution or connector', async (f) => {
      const sibling = await f.establish('sibling-team', f.teams[1]!, f.person.user)
      await f.runAs(sibling, async () => {
        assert.equal(await f.db.agent.findUnique({ where: { id: f.seeded.agent.id } }), null)
        assert.equal(await f.db.run.findUnique({ where: { id: f.seeded.run.id } }), null)
        assert.equal(await f.db.mcpServerInstance.findUnique({ where: { id: f.seeded.instance.id } }), null)
        assert.equal(await f.db.toolGrant.findUnique({ where: { id: f.seeded.grant.id } }), null)
      })
    })
    await runCase('owner_admin', 'Owner/Admin parity survives a held provider response under the original source', async (f) => {
      const reached = deferred(), release = deferred(), before = await f.usageCount()
      const io = provider({ call: async () => { reached.resolve(); await release.promise } })
      const pending = f.run(async () => (await f.prepare(io.manager)).dispatch())
      try {
        await Promise.race([reached.promise, pending])
        f.setRecipientRole('owner')
        release.resolve()
        assert.equal((await pending).success, true)
        assert.equal(await f.usageCount(), before + 1)
      } finally { release.resolve(); f.setRecipientRole('admin') }
    })
    await runCase('signing_retirement', 'retirement during actual UOA signing refuses app-key access and provider effects', async (f) => {
      const reached = deferred(), release = deferred(), before = await f.usageCount(), reads = f.keyReads()
      const io = provider()
      f.holdNextDelegation(async () => { reached.resolve(); await release.promise })
      const pending = f.run(async () => (await f.prepare(io.manager)).dispatch()), refused = assert.rejects(pending)
      void refused.catch(() => {})
      try {
        await Promise.race([reached.promise, pending])
        f.setRecipientRole('member')
        release.resolve()
        await refused
        assert.equal(f.keyReads(), reads); assert.equal(io.counts().opens, 0); assert.equal(io.counts().calls, 0)
        assert.equal(await f.usageCount(), before)
      } finally { release.resolve(); f.setRecipientRole('admin'); f.holdNextDelegation() }
    })
    await runCase('cross_team_identity', 'cross-Team identity is refused before the app key is read', async (f) => {
      const io = provider(), reads = f.keyReads()
      const originalIdentity = f.actorContext.actionContext.uoaIdentity!
      try {
        f.actorContext.actionContext.uoaIdentity = { ...originalIdentity, teamId: f.teams[1]!.externalTeamId! }
        await f.run(async () => {
          const held = await f.prepare(io.manager)
          assert.equal(held.toolset.entries.some((entry) => entry.deepCrm), false)
          assert.equal(held.toolset.entries.some((entry) => entry.registryEntryId === f.seeded.row.id), false)
        })
      } finally { f.actorContext.actionContext.uoaIdentity = originalIdentity }
      assert.equal(f.keyReads(), reads); assert.equal(io.counts().calls, 0)
    })
    await runCase('borrowed_signer', 'a borrowed same-Team signer cannot replace the original human before app-key access', async (f) => {
      const io = provider(), reads = f.keyReads(), originalIdentity = f.actorContext.actionContext.uoaIdentity!
      try {
        f.actorContext.actionContext.uoaIdentity = { ...originalIdentity, subject: f.author.subject }
        await assert.rejects(f.run(async () => (await f.prepare(io.manager)).dispatch()))
        assert.equal(f.keyReads(), reads); assert.equal(io.counts().opens, 0); assert.equal(io.counts().calls, 0)
      } finally { f.actorContext.actionContext.uoaIdentity = originalIdentity }
    })
    await runCase('private_namesake', 'a private catalogue called DeepCRM remains ordinary and cannot read an app key', async (f) => {
      const fake = await f.runAs(f.person, () => f.db.mcpCatalogEntry.create({ data: { ...f.own,
        createdBy: f.person.userId, ownerUserId: f.person.userId, dataKind: 'TEAM_CATALOG_ENTRY',
        name: 'deep-crm', label: 'Private same-name fixture', description: 'No native source',
        authMethod: 'none', authConfig: { method: 'none' }, protocol: 'http', status: 'published', visibility: 'private',
        defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' } } }))
      const io = provider(), reads = f.keyReads()
      let instanceId = '', rowId = ''
      try {
        await f.runAs(f.person, async () => {
          const instance = await f.db.mcpServerInstance.create({ data: { ...f.own, catalogEntryId: fake.id,
            scopeType: 'team', scopeId: f.own.teamId, installedBy: f.person.userId, lifecycleState: 'active' } })
          instanceId = instance.id
          const row = await f.db.toolRegistryEntry.create({ data: { ...f.own, dataKind: 'TEAM_TOOL',
            scopeKey: `mcp:${f.own.organizationId}:team:${f.own.teamId}`,
            toolId: `mcp:${instance.id}:mcp_crm_original_fixture`, label: 'Fake namesake',
            description: 'An ordinary private connector', overview: 'An ordinary private connector',
            inputSchema: { type: 'object', properties: {} },
            handlerKind: 'mcp', source: 'mcp_remote', transport: 'mcp', status: 'active', mcpInstanceId: instance.id,
            transportConfig: { transport: 'mcp', serverId: instance.id, toolName: 'mcp_crm_original_fixture' } } })
          rowId = row.id
          await f.db.toolGrant.update({ where: { id: f.seeded.grant.id }, data: { state: 'denied' } })
        })
        await f.run(async () => {
          const held = await f.prepare(io.manager)
          assert.equal(held.toolset.entries.some((entry) => entry.deepCrm), false)
          assert.ok(held.toolset.entries.some((entry) => entry.registryEntryId === rowId))
        })
        assert.equal(f.keyReads(), reads); assert.equal(io.counts().calls, 0)
      } finally {
        await f.runAs(f.person, async () => {
          if (rowId) await f.db.toolRegistryEntry.delete({ where: { id: rowId } })
          if (instanceId) await f.db.mcpServerInstance.delete({ where: { id: instanceId } })
        })
        await f.runAs(f.person, () => f.db.mcpCatalogEntry.delete({ where: { id: fake.id } }))
        await f.restore()
      }
    })
    for (const retirement of ['grant', 'instance'] as const) {
      await runCase(`open_${retirement}`, `retiring the actual ${retirement} during provider open causes zero call effects`, async (f) => {
        const reached = deferred(), release = deferred()
        const io = provider({ open: async () => { reached.resolve(); await release.promise } })
        const before = await f.usageCount()
        let sink = createConsumedSourceSink()
        const pending = f.run(async () => {
          const held = await f.prepare(io.manager)
          sink = held.sink
          return held.dispatch()
        })
        const refused = assert.rejects(pending)
        void refused.catch(() => {})
        try {
          await Promise.race([reached.promise, pending.then(() => { throw new Error('The original provider open was not reached.') })])
          await f.runAs(f.person, async () => {
            if (retirement === 'grant') await f.db.toolGrant.update({ where: { id: f.seeded.grant.id }, data: { state: 'denied' } })
            else await f.db.mcpServerInstance.update({ where: { id: f.seeded.instance.id }, data: { lifecycleState: 'paused' } })
          })
        } finally { release.resolve() }
        try {
          await refused
          assert.equal(io.counts().opens, 1); assert.equal(io.counts().calls, 0)
          assert.equal(sink.size(), 0); assert.equal(await f.usageCount(), before)
        } finally { await f.restore() }
      })
    }
    for (const retirement of ['grant', 'agent_policy', 'bytes', 'instance', 'enablement', 'enablement_resume', 'descriptor',
      'deployment_url', 'role', 'original_receipt'] as const) {
      await runCase(`result_${retirement}`, `held result after ${retirement} retirement cannot return, disclose or meter`, async (f) => {
        const reached = deferred(), release = deferred(), before = await f.usageCount()
        const io = provider({ call: async () => { reached.resolve(); await release.promise } })
        let jobId = '', sink = createConsumedSourceSink()
        const pending = f.run(async (id) => {
          jobId = id
          const held = await f.prepare(io.manager); sink = held.sink
          return held.dispatch()
        })
        const refused = assert.rejects(pending)
        void refused.catch(() => {})
        try {
          await Promise.race([reached.promise, pending.then(() => { throw new Error('The original provider call was not reached.') })])
          if (retirement === 'role') f.setRecipientRole('member')
          else if (retirement === 'deployment_url') process.env.NESSIE_DEEPCRM_MCP_URL = 'https://93.184.216.35/mcp'
          else if (retirement === 'descriptor') await f.offline.query(
            'UPDATE public.mcp_catalog_entries SET short_description=$2 WHERE id=$1',
            [DEEPCRM_CATALOG_ID, 'REFUSED-NATIVE-DESCRIPTOR-CHANGE'])
          else if (retirement === 'original_receipt') assert.equal((await f.offline.query(`
            UPDATE security.job_claim_receipts SET settled_at=clock_timestamp()
            WHERE queue_job_id=$1 AND organization_id=$2 AND settled_at IS NULL`, [jobId, f.own.organizationId])).rowCount, 1)
          else await f.runAs(f.person, async () => {
            if (retirement === 'grant') await f.db.toolGrant.update({ where: { id: f.seeded.grant.id }, data: { state: 'denied' } })
            if (retirement === 'agent_policy') await f.db.agent.update({ where: { id: f.seeded.agent.id },
              data: { toolPolicy: { [f.seeded.row.id]: false } } })
            if (retirement === 'bytes') await f.db.toolRegistryEntry.update({ where: { id: f.seeded.row.id },
              data: { inputSchema: { type: 'object', properties: { changed: { type: 'boolean' } } } } })
            if (retirement === 'instance') await f.db.mcpServerInstance.update({ where: { id: f.seeded.instance.id },
              data: { lifecycleState: 'paused' } })
            if (retirement === 'enablement' || retirement === 'enablement_resume') {
              await f.db.productTeamEnablement.update({
                where: { id: f.seeded.enablement.id }, data: { enabled: false },
              })
              if (retirement === 'enablement_resume') await f.db.productTeamEnablement.update({
                where: { id: f.seeded.enablement.id }, data: { enabled: true },
              })
            }
          })
        } finally { release.resolve() }
        try {
          await refused
          assert.equal(io.counts().calls, 1); assert.equal(sink.size(), 0)
          assert.equal(await f.usageCount(), before)
        } finally {
          f.setRecipientRole('admin')
          process.env.NESSIE_DEEPCRM_MCP_URL = DEEPCRM_FIXTURE_URL
          if (retirement === 'descriptor') await f.offline.query(
            'UPDATE public.mcp_catalog_entries SET short_description=$2 WHERE id=$1',
            [DEEPCRM_CATALOG_ID, readPublicConnectorManifest().connectors[2]!.short_description])
          await f.restore()
        }
      })
    }
    await runCase('forged_provenance', 'unproved provenance cannot trigger app-key reads with the reserved name and ID', async (f) => {
      const native = await f.offline.query('SELECT control_provenance_digest FROM public.mcp_catalog_entries WHERE id=$1', [DEEPCRM_CATALOG_ID])
      const io = provider(), reads = f.keyReads()
      try {
        await f.offline.query('UPDATE public.mcp_catalog_entries SET control_provenance_digest=$2 WHERE id=$1',
          [DEEPCRM_CATALOG_ID, 'c'.repeat(64)])
        await f.run(async () => {
          const held = await f.prepare(io.manager)
          assert.equal(held.toolset.entries.some((entry) => entry.deepCrm), false)
        })
        assert.equal(f.keyReads(), reads); assert.equal(io.counts().calls, 0)
      } finally { await f.offline.query('UPDATE public.mcp_catalog_entries SET control_provenance_digest=$2 WHERE id=$1',
        [DEEPCRM_CATALOG_ID, native.rows[0].control_provenance_digest]) }
    })
    await runCase('original_session', 'held original session retirement never follows a replacement sign-in', async (f) => {
      const reached = deferred(), release = deferred(), before = await f.usageCount()
      const io = provider({ call: async () => { reached.resolve(); await release.promise } })
      let sink = createConsumedSourceSink()
      const pending = f.run(async () => {
        const held = await f.prepare(io.manager); sink = held.sink; return held.dispatch()
      })
      const refused = assert.rejects(pending)
      void refused.catch(() => {})
      try {
        await Promise.race([reached.promise, pending])
        await f.establish('successor', f.teams[0]!, f.person.user)
        await f.fixture.authSession.update({ where: { id: f.person.sid }, data: { revokedAt: new Date() } })
      } finally { release.resolve() }
      await refused; assert.equal(io.counts().calls, 1); assert.equal(sink.size(), 0)
      assert.equal(await f.usageCount(), before)
    })
    assert.deepEqual([...registered], [...DEEPCRM_PROVIDER_CASES])
    assert.equal(executed, 1)
  })
