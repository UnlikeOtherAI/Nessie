import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'
import { CommsSourceAuthorityError, decodeClientsReplyToken, prepareCommsQuestionReplyAuthority } from '@nessie/team-admin'
import { recoverClientsQuestionAnswer } from '../../worker/src/control/clients-question-recovery.js'
import { wakeClientsConversation } from '../../worker/src/control/clients-reply-run.js'
import { receipt, withQuestion } from './clients-question-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('legacy bound question cannot adopt a current product link or newer identity epoch', async () => {
  await withQuestion(async f => {
    const { cardId } = await f.ask()
    assert.equal((await f.share(cardId)).statusCode, 200)
    await f.prisma.run.update({ where: { id: f.initialRun.id }, data: { status: 'completed' } })
    const question = await f.prisma.commsQuestion.findUniqueOrThrow({ where: { cardId } })
    assert.deepEqual(await wakeClientsConversation(f.prisma, {
      conversationId: f.conversation.id, questionAnswerId: question.id,
    }), { kind: 'started' })
    const run = await f.prisma.run.findFirstOrThrow({ where: { agentId: f.agentId,
      id: { not: f.initialRun.id } }, orderBy: { createdAt: 'desc' } })
    const token = decodeClientsReplyToken(await receipt(f.contextFor(run.id)))
    assert.ok(token)
    const externalOrgId = randomUUID()
    const externalTeamId = randomUUID()
    await f.prisma.organization.update({ where: { id: f.organizationId }, data: { externalOrgId } })
    await f.prisma.team.update({ where: { id: f.teamId }, data: { externalOrgId, externalTeamId } })
    // Historical product links are deliberately present: they cannot supply the missing captured source.
    for (const userId of [f.memberId, f.staff.id]) {
      await f.prisma.productAccountLink.create({ data: { organizationId: f.organizationId,
        userId, productSlug: 'nessie', status: 'linked', activeOrgId: externalOrgId,
        activeTeamId: externalTeamId, uoaSub: randomUUID(), uoaTokenVersion: 5 } })
    }
    const prepare = () => prepareCommsQuestionReplyAuthority(f.prisma, { organizationId: f.organizationId,
      agentId: f.agentId, runId: run.id, purpose: CLIENTS_REPLY_PURPOSE, conversationId: f.conversation.id,
      receipt: token })
    await assert.rejects(prepare(), error => error instanceof CommsSourceAuthorityError && error.status === 'denied')
    await f.prisma.run.update({ where: { id: run.id }, data: { status: 'failed', finishedAt: new Date() } })
    const task = await f.prisma.task.findFirstOrThrow({ where: { runId: run.id } })
    await f.prisma.taskEvent.create({ data: { taskId: task.id, eventType: 'run.failed',
      payload: { message: 'UOA_AUTHORIZATION_DENIED' } } })
    const recovered = await recoverClientsQuestionAnswer(f.prisma, question.id)
      .catch(error => { assert.ok(error instanceof CommsSourceAuthorityError); return null })
    assert.equal(recovered, null, 'a replacement login cannot revive work with no original bound proof')
    assert.equal(await f.prisma.commsMessage.count({ where: { conversationId: f.conversation.id,
      kind: 'outbound' } }), 0)
  })
})
