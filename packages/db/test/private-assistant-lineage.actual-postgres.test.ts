import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  createScopedPgPool, createTeamScopeAdmitter, disconnectPrismaClient, getPrismaClient,
  withAdmittedTeamScope, type TeamScopeAdmission,
} from '../src/index.js'

const required = (key: string): string => {
  const value = process.env[key]
  assert.ok(value, `${key} required; private descendant PostgreSQL proof cannot skip.`)
  return value
}

type Home = { agent: string; channel: string; thread: string; message: string; run: string;
  checkpoint: string; document: string; chunk: bigint; page: string; version: string;
  template: string; todo: string; step: string; browser: string; tab: string; login: string;
  call: string; participant: string }

test('private assistant descendants require the original human throughout structural closure', async (t) => {
  const runtime = new URL(required('DATABASE_URL'))
  const migration = new URL(required('MIGRATION_DATABASE_URL'))
  const prefix = required('NESSIE_TEST_DATABASE_ROLE_PREFIX')
  assert.ok(runtime.username.startsWith(prefix) && migration.username.startsWith(prefix))
  assert.equal(runtime.pathname, migration.pathname)
  assert.match(runtime.pathname, /^\/nessie_team_isolation_db_[a-zA-Z0-9_]+$/)
  const fixture = new PrismaClient({ datasources: { db: { url: migration.toString() } }, log: [] })
  const org = await fixture.organization.create({ data: { name: `Private descendants ${randomUUID()}` } })
  const humans = await Promise.all([0, 1].map(() => fixture.user.create({ data: {
    email: `${randomUUID()}@private-lineage.invalid`, displayName: 'Local fixture',
  } })))
  const teams = await Promise.all(['A', 'B'].map((name) => fixture.team.create({ data: { name, organizationId: org.id } })))
  const identity = (proof: number) => ({ human: humans[proof === 1 ? 1 : 0]!, team: teams[proof === 2 ? 1 : 0]! })
  const sessions = await Promise.all([0, 1, 2].map((proof) => {
    const { human, team } = identity(proof)
    return fixture.authSession.create({ data: { id: randomUUID(), userId: human.id,
      selectedOrganizationId: org.id, selectedTeamId: team.id } })
  }))
  const admitter = createTeamScopeAdmitter({ verify: async (proof): Promise<TeamScopeAdmission> => {
    assert.ok(proof === 0 || proof === 1 || proof === 2)
    const { human, team } = identity(proof)
    return { organizationId: org.id, teamId: team.id, principalId: human.id, principalKind: 'user',
      subjectVersion: '0', authorityKind: 'human_session', authorityRef: sessions[proof]!.id, authorityFence: '0',
      externalOrganizationId: null, externalTeamId: null, expiresAt: Date.now() + 30_000 }
  } })
  const scoped = async <T>(proof: number, body: () => Promise<T>): Promise<T> =>
    withAdmittedTeamScope(await admitter.admit(proof), body)
  const db = getPrismaClient({ connectionLimit: 1 })
  const native = createScopedPgPool(runtime.toString(), { max: 1 })
  const homes: Home[] = []
  let sharedMessage = ''
  try {
    await t.test('catalogue installs every compiled restrictive descendant policy and closes the internal traversal', async () => {
      const contracts = JSON.parse(readFileSync(new URL('../scripts/private-assistant-lineage.json', import.meta.url), 'utf8')) as {
        table: string; model: string; operations: string[]; structuralReferences: string[];
      }[]
      assert.equal(contracts.length, 214)
      const actual = await fixture.$queryRawUnsafe<{ table: string; restrictive: boolean; command: string }[]>(`
        SELECT c.relname AS "table",NOT p.polpermissive AS restrictive,p.polcmd::text AS command
        FROM pg_policy p JOIN pg_class c ON c.oid=p.polrelid JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND p.polname='private_pa_original_lineage' ORDER BY c.relname`)
      assert.deepEqual(actual, contracts.map(({ table }) => ({ table, restrictive: true, command: '*' }))
        .sort((left, right) => left.table.localeCompare(right.table)))
      assert.ok(contracts.find(({ model }) => model === 'RunDocumentChunk'))
      assert.ok(contracts.find(({ model }) => model === 'CallParticipant'))
      assert.ok(contracts.find(({ model }) => model === 'TaskChecklistStep'))
      await scoped(0, async () => {
        await assert.rejects(native.query('SELECT security.private_pa_lineage_visible($1,$2::uuid)',
          ['Run', randomUUID()]), { code: '42501' })
        await assert.rejects(native.query('SET ROLE nessie_reference_guard_owner'), { code: '42501' })
      })
    })
    await t.test('each original human creates and reads their actual private child graph', async () => {
      for (const proof of [0, 1, 2]) await scoped(proof, async () => {
        const { human, team } = identity(proof)
        const project = await db.project.create({ data: { organizationId: org.id, name: 'Own private graph' } })
        const agent = await db.agent.create({ data: { organizationId: org.id, ownerUserId: human.id,
          name: 'Personal assistant', agentKind: 'personal_assistant', systemManaged: true,
          surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user', visibility: 'private' } })
        const channel = await db.channel.create({ data: { organizationId: org.id, teamId: team.id,
          projectId: project.id, label: 'Own private room', slug: randomUUID(), type: 'dm', visibility: 'private',
          systemChannelType: 'personal_assistant', dmKey: `pa:${org.id}:${human.id}` } })
        await db.channelMember.create({ data: { channelId: channel.id, userId: human.id } })
        await db.agentBinding.create({ data: { channelId: channel.id, agentId: agent.id, principalUserId: human.id } })
        const thread = await db.thread.create({ data: { channelId: channel.id, agentId: agent.id } })
        const message = await db.message.create({ data: { threadId: thread.id, userId: human.id,
          role: 'user', content: `Original private message ${proof}` } })
        const run = await db.run.create({ data: { agentId: agent.id, threadId: thread.id, principalUserId: human.id } })
        const checkpoint = await db.runCheckpoint.create({ data: { organizationId: org.id, runId: run.id,
          agentId: agent.id, threadId: thread.id, rootMessageId: message.id, reason: 'fixture', note: 'Private checkpoint' } })
        const tool = await db.toolCall.create({ data: { runId: run.id, agentId: agent.id,
          toolName: 'create_document', inputSummary: 'Own private document', startedAt: new Date() } })
        const document = await db.runDocumentSession.create({ data: { organizationId: org.id, runId: run.id,
          threadId: thread.id, agentId: agent.id, invocationId: randomUUID(), toolCallId: tool.id } })
        const chunk = await db.runDocumentChunk.create({ data: { sessionId: document.id, offset: 0, content: 'Private document bytes' } })
        const space = await db.knowledgeSpace.create({ data: { organizationId: org.id, projectId: project.id,
          name: 'Own core documents', createdBy: human.id } })
        const page = await db.knowledgePage.create({ data: { organizationId: org.id, projectId: project.id,
          spaceId: space.id, title: 'Private working rules', createdBy: human.id, documentRole: 'working_rules' } })
        const version = await db.knowledgePageVersion.create({ data: { pageId: page.id, versionNumber: 1,
          body: 'Private working rules', authorType: 'user', authorId: human.id } })
        await db.agentCoreDocument.create({ data: { agentId: agent.id, pageId: page.id, role: 'working_rules' } })
        // This legitimate page/version/core-document cycle must terminate.
        await db.knowledgePage.update({ where: { id: page.id }, data: { publishedVersionId: version.id } })
        const template = await db.agentTodoTemplate.create({ data: { organizationId: org.id, agentId: agent.id,
          principalUserId: human.id, createdByUserId: human.id, authorType: 'user', name: 'Own private routine', steps: [] } })
        const todo = await db.agentTodo.create({ data: { organizationId: org.id, agentId: agent.id,
          principalUserId: human.id, createdByUserId: human.id,
          templateId: template.id, templateVersion: template.version,
          title: 'Own reminder work', threadId: thread.id } })
        const step = await db.agentTodoStep.create({ data: { todoId: todo.id, sequence: 0, key: 'own',
          title: 'Own private step', instructions: 'Original private instructions' } })
        const connection = await db.cloudBrowserConnection.create({ data: { organizationId: org.id,
          scope: 'user', userId: human.id, createdByUserId: human.id, apiKeyRef: `fixture-${randomUUID()}`,
          projectId: 'opaque-provider-project' } })
        const browser = await db.agentBrowser.create({ data: { organizationId: org.id, agentId: agent.id,
          connectionId: connection.id, principalUserId: human.id, browserbaseContextId: `context-${randomUUID()}` } })
        const tab = await db.agentBrowserTab.create({ data: { organizationId: org.id, agentBrowserId: browser.id,
          position: 0, url: 'https://fixture.invalid/private', title: 'Private tab' } })
        const login = await db.agentBrowserLogin.create({ data: { organizationId: org.id,
          agentBrowserId: browser.id, userId: human.id, serviceHint: 'Own service' } })
        const call = await db.call.create({ data: {
          channelId: channel.id, startedById: human.id, createdViaAgentId: agent.id } })
        const participant = await db.callParticipant.create({ data: { callId: call.id, userId: human.id } })
        await db.messageEmbedding.create({ data: { messageId: message.id, contentHash: randomUUID() } })
        homes.push({ agent: agent.id, channel: channel.id, thread: thread.id, message: message.id, run: run.id,
          checkpoint: checkpoint.id, document: document.id, chunk: chunk.id, page: page.id, version: version.id,
          template: template.id, todo: todo.id, step: step.id, browser: browser.id, tab: tab.id, login: login.id,
          call: call.id, participant: participant.id })
        assert.equal((await db.runDocumentChunk.findUniqueOrThrow({ where: { id: chunk.id } })).content, 'Private document bytes')
        assert.equal((await db.knowledgePageVersion.findUniqueOrThrow({ where: { id: version.id } })).body, 'Private working rules')
        assert.equal((await db.agentBrowserTab.findUniqueOrThrow({ where: { id: tab.id } })).title, 'Private tab')
      })
    })
    const rows = (home: Home): [string, string | bigint][] => [
      ['agents', home.agent], ['channels', home.channel], ['threads', home.thread], ['messages', home.message],
      ['runs', home.run], ['run_checkpoints', home.checkpoint], ['run_document_sessions', home.document],
      ['run_document_chunks', home.chunk], ['knowledge_pages', home.page], ['knowledge_page_versions', home.version],
      ['agent_todo_templates', home.template], ['agent_todos', home.todo], ['agent_todo_steps', home.step], ['agent_browsers', home.browser],
      ['agent_browser_tabs', home.tab], ['agent_browser_logins', home.login], ['calls', home.call], ['call_participants', home.participant],
    ]
    await t.test('same-Team colleagues and the same human in a sibling Team cannot read or delete private descendants', async () => {
      for (const proof of [0, 1, 2]) await scoped(proof, async () => {
        for (const other of [0, 1, 2].filter((item) => item !== proof)) {
          for (const [table, id] of rows(homes[other]!)) {
            assert.match(table, /^[a-z_]+$/)
            assert.equal((await native.query(`SELECT id FROM public.${table} WHERE id=$1`, [id])).rowCount, 0, table)
            assert.equal((await native.query(`DELETE FROM public.${table} WHERE id=$1`, [id])).rowCount, 0, table)
          }
          assert.equal(await db.messageEmbedding.findUnique({ where: { messageId: homes[other]!.message } }), null)
          assert.equal(await db.agentCoreDocument.findUnique({ where: { pageId: homes[other]!.page } }), null)
          assert.equal((await db.agentTodoStep.updateMany({ where: { id: homes[other]!.step }, data: { title: 'Foreign edit' } })).count, 0)
        }
      })
    })
    await t.test('raw and Prisma writes cannot attach another original human private parent', async () => {
      await scoped(1, async () => {
        const own = homes[1]!, other = homes[0]!
        await assert.rejects(db.runDocumentChunk.create({ data: { sessionId: other.document, offset: 100, content: 'Borrowed parent' } }))
        await assert.rejects(db.agentTodoStep.create({ data: { todoId: other.todo, sequence: 100, key: randomUUID(),
          title: 'Borrowed parent', instructions: 'Private' } }))
        await assert.rejects(db.callParticipant.create({ data: { callId: other.call, userId: humans[1]!.id } }))
        await assert.rejects(db.knowledgePageVersion.create({ data: { pageId: other.page, versionNumber: 2,
          body: 'Borrowed parent', authorType: 'user', authorId: humans[1]!.id } }))
        await assert.rejects(native.query(`INSERT INTO public.run_document_chunks(session_id,offset,content)
          VALUES($1::uuid,100,'Borrowed parent')`, [other.document]))
        await assert.rejects(db.run.update({ where: { id: own.run }, data: { continuationOfRunId: other.run } }))
        await assert.rejects(db.knowledgePage.update({ where: { id: own.page }, data: { parentPageId: other.page } }))
        await assert.rejects(db.message.update({ where: { id: own.message }, data: { rootMessageId: other.message } }))
      })
    })
    await t.test('personal mailbox credentials require their owner in addition to an agent grant', async () => {
      let mailbox = '', grant = '', credential = '', publicAgent = '', shared = ''
      await scoped(0, async () => {
        const agent = await db.agent.create({ data: { organizationId: org.id, name: 'Shared mail agent' } })
        publicAgent = agent.id
        const connection = await db.mailboxConnection.create({ data: { organizationId: org.id,
          ownerUserId: humans[0]!.id, label: 'Own mailbox', address: 'private@fixture.invalid',
          imapHost: 'imap.fixture.invalid', imapPort: 993, smtpHost: 'smtp.fixture.invalid', smtpPort: 465, username: 'own' } })
        mailbox = connection.id
        const access = await db.mailboxConnectionAgentAccess.create({ data: { organizationId: org.id,
          connectionId: connection.id, agentId: agent.id } })
        grant = access.id
        const secret = await db.mailboxConnectionCredential.create({ data: {
          connectionId: connection.id, secretCiphertext: 'sealed-fixture-value' } })
        credential = secret.id
        const stored = await db.mailboxConnectionCredential.findUniqueOrThrow({ where: { id: secret.id } })
        assert.equal(stored.connectionId, mailbox)
        const teamMailbox = await db.mailboxConnection.create({ data: { organizationId: org.id,
          ownerUserId: null, label: 'Team mailbox', address: 'shared@fixture.invalid', imapHost: 'imap.fixture.invalid',
          imapPort: 993, smtpHost: 'smtp.fixture.invalid', smtpPort: 465, username: 'shared' } })
        shared = teamMailbox.id
      })
      await scoped(1, async () => {
        assert.equal((await db.agent.findUniqueOrThrow({ where: { id: publicAgent } })).name, 'Shared mail agent')
        assert.equal(await db.mailboxConnection.findUnique({ where: { id: mailbox } }), null)
        assert.equal(await db.mailboxConnectionCredential.findUnique({ where: { id: credential } }), null)
        assert.equal(await db.mailboxConnectionAgentAccess.findUnique({ where: { id: grant } }), null)
        assert.equal((await db.mailboxConnection.findUniqueOrThrow({ where: { id: shared } })).ownerUserId, null)
        await assert.rejects(db.mailboxConnectionAgentAccess.create({ data: { organizationId: org.id,
          connectionId: mailbox, agentId: publicAgent } }))
        assert.equal((await native.query('UPDATE mailbox_connection_credentials SET secret_ciphertext=$1 WHERE id=$2',
          ['foreign-value', credential])).rowCount, 0)
      })
      await scoped(2, async () => {
        assert.equal(await db.mailboxConnection.findUnique({ where: { id: mailbox } }), null)
        assert.equal(await db.mailboxConnectionCredential.findUnique({ where: { id: credential } }), null)
      })
      await scoped(0, async () => {
        const stored = await db.mailboxConnectionCredential.findUniqueOrThrow({ where: { id: credential } })
        assert.equal(stored.secretCiphertext, 'sealed-fixture-value')
      })
    })
    await t.test('an ordinary Team room remains reachable while a PA provenance reference hides its derived message', async () => {
      let sharedChannel = '', privateMessage = ''
      await scoped(0, async () => {
        const project = await db.project.create({ data: { organizationId: org.id, name: 'Shared room' } })
        const channel = await db.channel.create({ data: { organizationId: org.id, teamId: teams[0]!.id,
          projectId: project.id, label: 'Shared room', slug: randomUUID() } })
        const thread = await db.thread.create({ data: { channelId: channel.id } })
        const message = await db.message.create({ data: { threadId: thread.id, userId: humans[0]!.id,
          role: 'user', content: 'Team message' } })
        sharedMessage = message.id
        const privateDerived = await db.message.create({ data: { threadId: thread.id, userId: humans[0]!.id,
          role: 'assistant', content: 'Private derived source', agentId: homes[0]!.agent } })
        sharedChannel = channel.id
        privateMessage = privateDerived.id
      })
      await scoped(1, async () => {
        assert.equal((await db.message.findUniqueOrThrow({ where: { id: sharedMessage } })).content, 'Team message')
        assert.equal(await db.message.findUnique({ where: { id: privateMessage } }), null)
        assert.equal((await db.channel.findUniqueOrThrow({ where: { id: sharedChannel } })).label, 'Shared room')
      })
    })
  } finally {
    await native.end()
    await disconnectPrismaClient()
    await fixture.$disconnect()
  }
})
