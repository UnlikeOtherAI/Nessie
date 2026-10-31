
import assert from 'node:assert/strict'
import test from 'node:test'
import { createHostConversationApi } from '../src/facades/site-agents/host-conversations'
import { siteAgentHostCards } from '../src/lib/site-agent-host-cards'

const a='22222222-2222-4222-8222-222222222222',b='33333333-3333-4333-8333-333333333333'
const turn='44444444-4444-4444-8444-444444444444'
const page=(title:string,activityVersion=2)=>({messages:[{role:'user',content:title}],nextCursor:null,
  activityVersion,runningElsewhere:false,interrupted:false})
const tick=()=>new Promise((resolve)=>setImmediate(resolve))

test('reversed history responses commit only the last selection and block sends synchronously',async()=>{
  const pending:Array<(value:unknown)=>void>=[]
  const api=createHostConversationApi(async()=>new Promise((resolve)=>pending.push(resolve)))
  const committed:string[]=[]
  const first=api.read(a,a,(messages)=>committed.push(messages[0]!.content))
  assert.equal(api.session.canSend(),false)
  await assert.rejects(api.session.begin('Do not send during selection.',a))
  await tick()
  const second=api.read(b,a,(messages)=>committed.push(messages[0]!.content))
  await tick()
  pending[1]!(page('Selected B'));await second
  pending[0]!(page('Stale A'));await first
  assert.deepEqual(committed,['Selected B'])
  assert.equal(api.getConversationId(),b)
  assert.equal(api.session.canSend(),true)
})

test('new chat cancels a pending history selection without replacing its draft later',async()=>{
  let finish!:(value:unknown)=>void
  const api=createHostConversationApi(async()=>new Promise((resolve)=>{finish=resolve}))
  const committed:string[]=[]
  const first=api.read(a,a,()=>committed.push('stale'))
  await tick()
  assert.equal(api.newConversation(()=>committed.push('new')),true)
  finish(page('Older chat'));await first
  assert.deepEqual(committed,['new'])
  assert.equal(api.getConversationId(),null)
})

test('a lost acceptance response retries the same submission key and old cleanup cannot stop a newer turn',async()=>{
  const calls:Array<{method:string;body:Record<string,unknown>}>=[]
  let lost=true,sequence=0
  const api=createHostConversationApi(async(method,body)=>{
    const input=body as Record<string,unknown>;calls.push({method,body:input})
    if(method==='turns/start') {
      if(lost){lost=false;throw new TypeError('synthetic response loss')}
      sequence+=1
      return {conversationId:a,turnId:sequence===1?turn:b,status:'running'}
    }
    return {stopped:true}
  })
  await assert.rejects(api.session.begin('One accepted request.',a))
  await api.session.begin('One accepted request.',a)
  assert.equal(calls[0]!.body.clientTurnId,calls[1]!.body.clientTurnId)
  await api.session.finish(turn,'stopped')
  await api.session.begin('A deliberate second request.',a)
  await api.session.finish(turn,'interrupted')
  assert.equal(calls.filter((call)=>call.method==='turns/stop').length,1)
  assert.equal(api.session.canSend(),false)
  await api.session.finish(b,'stopped')
})

test('read receipts never cover a version beyond the displayed transcript',async()=>{
  const marked:unknown[]=[]
  const api=createHostConversationApi(async(method,body)=>{
    if(method==='conversations/read') return page('Displayed',3)
    marked.push(body);return {readVersion:3}
  })
  await api.read(a,b,()=>undefined)
  await api.markRead(a,4)
  await api.markRead(b,3)
  await api.markRead(a,3)
  assert.deepEqual(marked,[{conversationId:a,throughVersion:3}])
})

test('only successful host tool metadata produces cards, and references carry no action or facts',()=>{
  const card={type:'host_resource',schemaVersion:1,resource:{type:'proposal',id:a}}
  assert.deepEqual(siteAgentHostCards({hostResourceCards:[card]}),[card])
  for(const input of [{isError:true,hostResourceCards:[card]},{reply:'A proposed card',cards:[card]},
    {hostResourceCards:[{...card,approval:'approve'}]},{hostResourceCards:[card,card,card,card,card]}])
    assert.deepEqual(siteAgentHostCards(input),[])
})
