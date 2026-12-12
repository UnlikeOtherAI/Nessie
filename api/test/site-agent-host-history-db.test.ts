import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { loadSiteAgentAuthority } from '../src/services/site-agent-authority.js'
import { recordSiteAgentPage } from '../src/services/site-agent-observations.js'
import { answerHostTurnRound, claimHostTurnAction, listHostConversations,
  markHostConversationRead, readHostConversation, recordHostTurnCards, startHostTurn, stopHostTurn } from '../src/services/site-agent-host-history.js'
import { hostFixture } from './site-agent-host.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type StoredTurn = { id: string; clientTurnId: string; status: string; updatedAt: string; rounds: Array<Record<string, unknown>> }
const turnsOf = async (f: Awaited<ReturnType<typeof hostFixture>>, conversationId: string): Promise<StoredTurn[]> => {
  const conv = await f.prisma.siteAgentHostConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { turns: true } })
  return (Array.isArray(conv.turns) ? conv.turns : []) as StoredTurn[]
}
const findTurn = async (f: Awaited<ReturnType<typeof hostFixture>>, conversationId: string, turnId: string): Promise<StoredTurn> => {
  const found = (await turnsOf(f, conversationId)).find((t) => t.id === turnId)
  if (!found) throw new Error(`Turn ${turnId} not found`)
  return found
}
const countByClientTurnId = async (f: Awaited<ReturnType<typeof hostFixture>>, clientTurnId: string): Promise<number> => {
  const convs = await f.prisma.siteAgentHostConversation.findMany({
    where: { clientTurnIds: { has: clientTurnId } },
    select: { turns: true },
  })
  return convs.flatMap((c) => (Array.isArray(c.turns) ? c.turns : []) as StoredTurn[])
    .filter((t) => t.clientTurnId === clientTurnId).length
}
const inputFor = (f: Awaited<ReturnType<typeof hostFixture>>, instanceId: string) => {
  const input = f.input()
  input.page.instanceId = instanceId; input.page.routeTemplate = '/'
  input.messages = [{ role: 'user', content: 'UNTRUSTED replacement goal must not become the accepted request.' }]
  return input
}
const actorFor = async (f: Awaited<ReturnType<typeof hostFixture>>, overrides?: Record<string, string>) =>
  f.redeem((await f.issue(overrides)).token)

dbTest('host history isolates people and installations; acceptance retries preserve one turn without creating humans', async () => {
  const f = await hostFixture()
  const second = await hostFixture()
  try {
    const firstSubject = randomUUID(), secondSubject = randomUUID()
    const fixtureUsers = { OR: [
      { uoaSub: { in: [firstSubject, secondSubject] } },
      { organizationMembers: { some: { organizationId: { in: [
        f.sponsor.tenant.organizationId, second.sponsor.tenant.organizationId,
      ] } } } },
    ] }
    const count = await f.prisma.user.count({ where: fixtureUsers })
    const a = await actorFor(f, { sub: firstSubject }), b = await actorFor(f, { sub: secondSubject })
    const instanceId = randomUUID()
    const request = { clientTurnId: randomUUID(), instanceId, text: 'Create an empty staging menu.' }
    const accepted = await Promise.all([startHostTurn(f.deps,a,request),startHostTurn(f.deps,a,request)])
    assert.equal(accepted[0]!.turnId, accepted[1]!.turnId)
    assert.equal(await countByClientTurnId(f, request.clientTurnId), 1)
    assert.equal(f.modelCalls.length,0)
    await assert.rejects(startHostTurn(f.deps,a,{ ...request,text:'A different request.' }))
    assert.equal((await listHostConversations(f.deps,b)).conversations.length,0)
    await assert.rejects(readHostConversation(f.deps,b,{ conversationId:accepted[0]!.conversationId,instanceId }))
    const otherInstallation = await actorFor(second, { sub: firstSubject })
    await assert.rejects(readHostConversation(second.deps,otherInstallation,{
      conversationId:accepted[0]!.conversationId,instanceId }))
    const fresh = await actorFor(f,{ sub: firstSubject, sid:'session_opaque_0000002' })
    const page = await readHostConversation(f.deps,fresh,{
      conversationId:accepted[0]!.conversationId,instanceId:randomUUID() })
    assert.equal(page.messages[0]?.content,request.text)
    assert.equal(await f.prisma.user.count({ where: fixtureUsers }),count)
    f.revoke()
    await assert.rejects(listHostConversations(f.deps,a))
  } finally { await second.close(); await f.close() }
})

dbTest('passive reads never take over another live window; expired owners recover without deleting history', async () => {
  const f = await hostFixture()
  try {
    const actor = await actorFor(f)
    const first = randomUUID(), second = randomUUID()
    const accepted = await startHostTurn(f.deps,actor,{ clientTurnId:randomUUID(),instanceId:first,text:'First task.' })
    const page = await readHostConversation(f.deps,actor,{ conversationId:accepted.conversationId,instanceId:second })
    assert.equal(page.runningElsewhere,true)
    assert.equal((await findTurn(f, accepted.conversationId, accepted.turnId)).status, 'running')
    const next = { conversationId:accepted.conversationId,clientTurnId:randomUUID(),instanceId:second,text:'Second task.' }
    await assert.rejects(startHostTurn(f.deps,actor,next))
    const staleTurns = (await turnsOf(f, accepted.conversationId)).map((t) =>
      t.id === accepted.turnId ? { ...t, updatedAt: new Date(Date.now() - 180_000).toISOString() } : t)
    await f.prisma.siteAgentHostConversation.update({
      where: { id: accepted.conversationId },
      data: { turns: staleTurns as never },
    })
    const recovered = await startHostTurn(f.deps,actor,next)
    assert.notEqual(recovered.turnId,accepted.turnId)
    assert.equal((await findTurn(f, accepted.conversationId, accepted.turnId)).status, 'interrupted')
    assert.equal((await turnsOf(f, accepted.conversationId)).length, 2)
  } finally { await f.close() }
})

dbTest('each round and page-action claim has one owner; current accepted text replaces supplied conversation claims', async () => {
  const f = await hostFixture()
  try {
    const actor = await actorFor(f), instanceId = randomUUID()
    const accepted = await startHostTurn(f.deps,actor,{clientTurnId:randomUUID(),instanceId,text:'Accepted staging task.'})
    const input = inputFor(f,instanceId)
    const round = await answerHostTurnRound(f.deps,actor,{turnId:accepted.turnId,roundIndex:0,input})
    assert.ok(round.actionDigest)
    const sent = JSON.stringify(f.modelCalls[0]?.messages)
    assert.ok(sent.includes('Accepted staging task.'))
    assert.ok(!sent.includes('UNTRUSTED replacement goal'))
    await assert.rejects(answerHostTurnRound(f.deps,actor,{turnId:accepted.turnId,roundIndex:0,input}))
    assert.equal(f.modelCalls.length,1)
    const claims = await Promise.allSettled([0,1].map(() => claimHostTurnAction(f.deps,actor,{
      turnId:accepted.turnId,roundIndex:0,instanceId,actionDigest:round.actionDigest!,
    })))
    assert.equal(claims.filter((value) => value.status === 'fulfilled').length,1)
    f.answer({reply:'The staging task is complete.',turnState:'complete'})
    await answerHostTurnRound(f.deps,actor,{turnId:accepted.turnId,roundIndex:1,input})
    const page = await readHostConversation(f.deps,actor,{conversationId:accepted.conversationId,instanceId})
    assert.equal(page.messages.at(-1)?.content,'The staging task is complete.')
    const rows = (await findTurn(f, accepted.conversationId, accepted.turnId)).rounds
    assert.ok(!JSON.stringify(rows).includes('"ref":"r1"'))
    assert.ok(!JSON.stringify(rows).includes('capabilityFingerprint'))
    await assert.rejects(claimHostTurnAction(f.deps,actor,{
      turnId:accepted.turnId,roundIndex:0,instanceId,actionDigest:round.actionDigest!}))
  } finally { await f.close() }
})

dbTest('stopping a turn fences an in-flight answer before any action can be claimed', async () => {
  const f = await hostFixture()
  try {
    const actor = await actorFor(f), instanceId = randomUUID()
    const accepted = await startHostTurn(f.deps,actor,{clientTurnId:randomUUID(),instanceId,text:'Wait for a response.'})
    let entered!: () => void, finish!: () => void
    const started = new Promise<void>((resolve) => { entered=resolve })
    const waiting = new Promise<void>((resolve) => { finish=resolve })
    const deps = { ...f.deps, siteAgentDecisionClient:{ ...f.deps.siteAgentDecisionClient!,
      decide:async () => { entered(); await waiting; return {outputText:'',toolCalls:[{toolCallId:randomUUID(),toolName:'page_click',arguments:{ref:'r1'}}]} },
    } }
    const answering = answerHostTurnRound(deps,actor,{turnId:accepted.turnId,roundIndex:0,input:inputFor(f,instanceId)})
    await started
    await stopHostTurn(f.deps,actor,{turnId:accepted.turnId,instanceId,status:'stopped'})
    finish()
    await assert.rejects(answering)
    const stoppedTurn = await findTurn(f, accepted.conversationId, accepted.turnId)
    assert.equal(stoppedTurn.status,'stopped')
    const stoppedRound = (stoppedTurn.rounds as Array<{ actionClaimedAt: string | null }>)[0]!
    assert.equal(stoppedRound.actionClaimedAt,null)
  } finally { await f.close() }
})

dbTest('a changed page abandons only that inference round and continues with a fresh observation', async () => {
  const f = await hostFixture()
  try {
    const actor = await actorFor(f), instanceId = randomUUID()
    const accepted = await startHostTurn(f.deps,actor,{clientTurnId:randomUUID(),instanceId,text:'Continue after navigation.'})
    const input = inputFor(f,instanceId), nextEpoch = randomUUID()
    const authority = await loadSiteAgentAuthority({...f.deps,actor})
    const deps = {...f.deps,siteAgentDecisionClient:{...f.deps.siteAgentDecisionClient!,decide:async () => {
      await recordSiteAgentPage(f.prisma,{installationId:f.installation.id,scope:authority.scope,
        page:{epoch:nextEpoch,instanceId,routeTemplate:'/'}})
      return {outputText:'',toolCalls:[{toolCallId:randomUUID(),toolName:'page_click',arguments:{ref:'r1'}}]}
    }}}
    await assert.rejects(answerHostTurnRound(deps,actor,{turnId:accepted.turnId,roundIndex:0,input}),{code:'SITE_AGENT_ROUND_ABANDONED'})
    const abandonedTurn = await findTurn(f, accepted.conversationId, accepted.turnId)
    assert.equal(abandonedTurn.status,'running')
    assert.equal((abandonedTurn.rounds as Array<{ status: string }>)[0]!.status,'abandoned')
    input.page.epoch=nextEpoch
    f.answer({reply:'The new page is ready.',turnState:'complete'})
    await answerHostTurnRound(f.deps,actor,{turnId:accepted.turnId,roundIndex:1,input})
  } finally { await f.close() }
})

dbTest('read markers cover the displayed version and complete history pages independently of model-context limits', async () => {
  const f = await hostFixture()
  try {
    const actor = await actorFor(f),instanceId=randomUUID()
    let conversationId: string | undefined
    for(let index=0;index<12;index+=1) {
      const accepted=await startHostTurn(f.deps,actor,{...(conversationId?{conversationId}:{}),
        clientTurnId:randomUUID(),instanceId,text:'User message '+index})
      conversationId=accepted.conversationId
      f.answer({reply:'Reply '+index,turnState:'complete'})
      await answerHostTurnRound(f.deps,actor,{turnId:accepted.turnId,roundIndex:0,input:inputFor(f,instanceId)})
    }
    const id=conversationId!
    const latest=await readHostConversation(f.deps,actor,{conversationId:id,instanceId})
    assert.equal(latest.messages.length,10)
    assert.ok(latest.nextCursor)
    const older=await readHostConversation(f.deps,actor,{conversationId:id,instanceId,beforeTurnId:latest.nextCursor!})
    const oldest=await readHostConversation(f.deps,actor,{conversationId:id,instanceId,beforeTurnId:older.nextCursor!})
    assert.equal([...oldest.messages,...older.messages,...latest.messages].length,24)
    assert.equal(oldest.nextCursor,null)
    await markHostConversationRead(f.deps,actor,{conversationId:id,throughVersion:latest.activityVersion-1})
    assert.equal((await listHostConversations(f.deps,actor)).unreadCount,1)
    const row=await f.prisma.siteAgentHostConversation.findUniqueOrThrow({where:{id}})
    assert.equal(row.readVersion,row.activityVersion-1)
    await markHostConversationRead(f.deps,actor,{conversationId:id,throughVersion:latest.activityVersion})
    assert.equal((await listHostConversations(f.deps,actor)).unreadCount,0)
    const subject=actor.actionContext.siteAgentHost!.externalSubjectRef
    await f.prisma.siteAgentHostConversation.createMany({data:Array.from({length:51},(_,index)=>({
      installationId:f.installation.id,externalSubjectRef:subject,title:'History '+index,
    }))})
    const first=await listHostConversations(f.deps,actor)
    const second=await listHostConversations(f.deps,actor,{cursor:first.nextCursor!})
    assert.equal(first.conversations.length,50)
    assert.equal(second.conversations.length,2)
    assert.equal(new Set([...first.conversations,...second.conversations].map((value)=>value.id)).size,52)
  } finally { await f.close() }
})

dbTest('host cards persist only bounded references after a claimed host-tool action and recheck ownership',async()=>{
  const f=await hostFixture()
  try {
    const actor=await actorFor(f),instanceId=randomUUID()
    const accepted=await startHostTurn(f.deps,actor,{clientTurnId:randomUUID(),instanceId,text:'Propose replenishment.'})
    const input=inputFor(f,instanceId)
    // The tool name is persisted; executable arguments and product facts are not.
    f.answer({reply:'A draft is ready.',action:{name:'page_click',arguments:{ref:'r1'}}})
    const round=await answerHostTurnRound(f.deps,actor,{turnId:accepted.turnId,roundIndex:0,input})
    const card={type:'host_resource',schemaVersion:1,resource:{type:'replenishment_proposal',id:randomUUID()}}
    const request={turnId:accepted.turnId,roundIndex:0,instanceId,cards:[card]}
    await assert.rejects(recordHostTurnCards(f.deps,actor,request))
    await claimHostTurnAction(f.deps,actor,{
      turnId:accepted.turnId,roundIndex:0,instanceId,actionDigest:round.actionDigest!})
    await assert.rejects(recordHostTurnCards(f.deps,actor,request),'DOM clicks cannot claim product cards')
    // This fixture exercises the persistence boundary after a trusted tool claim, independently of inference.
    const cardTurns = await turnsOf(f, accepted.conversationId)
    const updatedTurns = cardTurns.map((t) => t.id === accepted.turnId
      ? { ...t, rounds: t.rounds.map((r) => r.roundIndex === 0 ? { ...r, actionName: 'page_tool_execute' } : r) }
      : t)
    await f.prisma.siteAgentHostConversation.update({
      where: { id: accepted.conversationId },
      data: { turns: updatedTurns as never },
    })
    const saved=await recordHostTurnCards(f.deps,actor,request)
    assert.deepEqual(saved.cards,[card])
    assert.deepEqual(await recordHostTurnCards(f.deps,actor,request),saved)
    await assert.rejects(recordHostTurnCards(f.deps,actor,{...request,cards:[{...card,quantity:50}]}))
    const stranger=await actorFor(f,{sub:'person_opaque_00000002'})
    await assert.rejects(recordHostTurnCards(f.deps,stranger,request))
    const transcript=await readHostConversation(f.deps,actor,{conversationId:accepted.conversationId,instanceId})
    assert.deepEqual(transcript.messages.at(-1)?.cards,[card])
    const stored=((await findTurn(f, accepted.conversationId, accepted.turnId)).rounds as Array<{ cards?: unknown }>)[0]!
    assert.deepEqual(stored.cards,[card])
    assert.ok(!JSON.stringify(stored).includes('quantity'))
    f.revoke()
    await assert.rejects(recordHostTurnCards(f.deps,actor,request))
  } finally {await f.close()}
})

dbTest('concurrent identical submissions in an existing conversation return the same accepted turn',async()=>{
  const f=await hostFixture()
  try {
    const actor=await actorFor(f),instanceId=randomUUID()
    const first=await startHostTurn(f.deps,actor,{clientTurnId:randomUUID(),instanceId,text:'Earlier request.'})
    await stopHostTurn(f.deps,actor,{turnId:first.turnId,instanceId,status:'stopped'})
    const request={conversationId:first.conversationId,clientTurnId:randomUUID(),instanceId,text:'One next request.'}
    const accepted=await Promise.all(Array.from({length:4},()=>startHostTurn(f.deps,actor,request)))
    assert.equal(new Set(accepted.map(turn=>turn.turnId)).size,1)
    assert.equal((await turnsOf(f, first.conversationId)).length, 2)
  } finally {await f.close()}
})

dbTest('stop waits for an accepted round transaction before reporting completion', async () => {
  const f = await hostFixture()
  let release = () => {}
  let holding: Promise<unknown> | undefined
  try {
    const actor = await f.redeem((await f.issue()).token)
    const instanceId = randomUUID()
    const turn = await startHostTurn(f.deps, actor, { clientTurnId: randomUUID(), instanceId, text: 'Stop serialization test.' })
    let locked = () => {}
    const acquired = new Promise<void>((resolve) => { locked = resolve })
    const finish = new Promise<void>((resolve) => { release = resolve })
    holding = f.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM site_agent_host_conversations WHERE id = ${turn.conversationId}::uuid FOR UPDATE`
      locked()
      await finish
    }, { timeout: 5000 })
    await acquired
    const stopping = stopHostTurn(f.deps, actor, { turnId: turn.turnId, instanceId, status: 'stopped' })
    const returnedBeforeRoundCommitted = await Promise.race([stopping.then(() => true), delay(500).then(() => false)])
    release()
    await Promise.all([holding, stopping])
    assert.equal((await findTurn(f, turn.conversationId, turn.turnId)).status, 'stopped')
    await stopHostTurn(f.deps, actor, { turnId: turn.turnId, instanceId, status: 'stopped' })
    assert.equal(returnedBeforeRoundCommitted, false, 'Stop returned while an accepted answer/action transaction still held its fence.')
  } finally { release(); await holding; await f.close() }
})


dbTest('a first-submission retry that reaches creation after the winner returns its accepted conversation', async () => {
  const f = await hostFixture()
  let release = () => {}
  let retry: Promise<unknown> | undefined
  try {
    const actor = await actorFor(f)
    const request = {clientTurnId:randomUUID(),instanceId:randomUUID(),text:'One accepted conversation.'}
    let entered = () => {}
    const waiting = new Promise<void>((resolve) => { entered=resolve })
    const continuation = new Promise<void>((resolve) => { release=resolve })
    const delayed=f.prisma.$extends({query:{siteAgentHostConversation:{
      create:async ({args,query}) => {entered();await continuation;return query(args)},
    }}})
    retry=startHostTurn({...f.deps,prisma:delayed as unknown as typeof f.prisma},actor,request)
    await waiting
    const accepted=await startHostTurn(f.deps,actor,request)
    release()
    assert.deepEqual(await retry,accepted)
    assert.equal(await f.prisma.siteAgentHostConversation.count({where:{installationId:f.installation.id}}),1)
    assert.equal(await countByClientTurnId(f, request.clientTurnId), 1)
  } finally {release();await retry?.catch(()=>undefined);await f.close()}
})
