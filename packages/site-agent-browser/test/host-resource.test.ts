
import assert from 'node:assert/strict'
import test from 'node:test'
import { createFrameResources } from '../src/resource-frame.js'
import { createHostResources } from '../src/resource-host.js'
import { readHostResourceReference, readHostResourcePresenter, type ResourceControl } from '../src/resource-contract.js'

const reference={type:'host_resource' as const,schemaVersion:1 as const,resource:{type:'proposal',id:'opaque_1'}}
const presenter={revision:'v1',blocks:[{type:'text' as const,markdown:'Current proposal'}],
  action:{type:'open_resource' as const,label:'Open proposal'}}
const tick=()=>new Promise((resolve)=>setImmediate(resolve))
const request=(action:'resolve'|'open',requestId=crypto.randomUUID())=>({
  type:'resource-request' as const,requestId,action,reference,
})

test('host cards accept bounded references and read-only blocks, never approval commands or URLs',()=>{
  assert.deepEqual(readHostResourceReference(reference),reference)
  for(const value of [{...reference,url:'https://other.test'},
    {...reference,resource:{type:'proposal',id:'../private'}},{...reference,schemaVersion:2}])
    assert.equal(readHostResourceReference(value),null)
  for(const value of [{...presenter,action:{type:'approve',label:'Approve'}},
    {...presenter,action:{type:'open_resource',label:'Open',url:'https://other.test'}},
    {...presenter,blocks:[{type:'input',key:'quantity'}]},
    {...presenter,blocks:[{type:'text',markdown:'x'.repeat(2001)}]}])
    assert.equal(readHostResourcePresenter(value),null)
})

test('each host card read and open checks current product authority and resolves current facts',async()=>{
  let allowed=true,authorizations=0,resolves=0,opens=0
  const events:string[]=[],messages:ResourceControl[]=[]
  const host=createHostResources((message)=>{messages.push(message);events.push('reply')},
    async()=>{authorizations+=1;return allowed},()=>true,()=>events.push('opened'))
  host.setAdapter({resolve:async()=>{resolves+=1;return presenter},open:async()=>{opens+=1;return true}})
  host.receive(request('resolve')); await tick()
  assert.equal(messages.at(-1)?.type,'resource-result')
  host.receive(request('open')); await tick()
  assert.equal(opens,1)
  assert.deepEqual(events.slice(-2),['reply','opened'])
  allowed=false
  host.receive(request('open'));await tick()
  assert.equal(opens,1)
  assert.equal(authorizations,3)
  assert.equal(resolves,2)
  assert.deepEqual(messages.at(-1),{type:'resource-result',requestId:(messages.at(-1) as {requestId:string}).requestId,
    result:{status:'unavailable'}})
  host.suspend()
})

test('replacing the host presenter aborts old reads and cannot open a stale proposal',async()=>{
  let finish!:(value:typeof presenter)=>void,opens=0
  const messages:ResourceControl[]=[]
  const host=createHostResources((message)=>messages.push(message),async()=>true,()=>true)
  host.setAdapter({resolve:()=>new Promise((resolve)=>{finish=resolve}),open:async()=>{opens+=1;return true}})
  host.receive(request('open'));await tick()
  host.setAdapter(undefined)
  finish(presenter);await tick()
  assert.equal(opens,0)
  assert.equal(messages.length,0)
  host.receive(request('resolve'));await tick()
  assert.equal(messages.length,1)
  host.suspend()
})

test('six cards queue behind four reads and an explicit open takes the next slot',async()=>{
  const sent:ResourceControl[]=[]
  const frame=createFrameResources(message=>sent.push(message),()=>true)
  const reads=Array.from({length:6},()=>frame.resolve(reference,new AbortController().signal))
  const opening=frame.open(reference,new AbortController().signal)
  assert.equal(sent.length,4)
  const requests=()=>sent.filter(message=>message.type==='resource-request')
  frame.receive({type:'resource-result',requestId:requests()[0]!.requestId,result:{status:'available',presenter}})
  await tick()
  assert.equal(requests()[4]?.action,'open')
  let replied=1
  while(replied<7){
    const request=requests()[replied]!
    frame.receive({type:'resource-result',requestId:request.requestId,
      result:request.action==='open'?{status:'opened'}:{status:'available',presenter}})
    replied+=1;await tick()
  }
  assert.ok((await Promise.all(reads)).every(result=>result.status==='available'))
  assert.equal((await opening).status,'opened')
  frame.dispose()
})

test('cancelling an open reaches the host before a delayed presenter can navigate',async()=>{
  let finish!:(value:typeof presenter)=>void,opens=0
  const host=createHostResources(message=>queueMicrotask(()=>frame.receive(message)),async()=>true,()=>true)
  const frame=createFrameResources(message=>queueMicrotask(()=>host.receive(message)),()=>true)
  host.setAdapter({resolve:()=>new Promise(resolve=>{finish=resolve}),open:async()=>{opens+=1;return true}})
  const controller=new AbortController()
  const opening=frame.open(reference,controller.signal)
  await tick();controller.abort();await tick()
  finish(presenter);await tick()
  assert.equal((await opening).status,'unavailable')
  assert.equal(opens,0)
  frame.dispose();host.suspend()
})
