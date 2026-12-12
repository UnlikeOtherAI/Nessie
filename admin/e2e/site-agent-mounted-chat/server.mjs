import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { createServer } from 'vite'

export const publicId='82bef2fb-6ce3-425b-8f97-27ad14803ce6'
export const proposalId='44444444-4444-4444-8444-444444444444'
const card={type:'host_resource',schemaVersion:1,resource:{type:'replenishment_proposal',id:proposalId}}

/** Real protected frame, shared controller and built loader; only admission and inference are synthetic. */
export const startMountedChatFixture=async()=>{
  const root=resolve(import.meta.dirname,'../..')
  const script=await readFile(resolve(root,'../packages/site-agent-browser/dist/site-agent.js'))
  let hostOrigin='',frameOrigin='',scenario='empty',conversations=[],running=null,held=[],failHistory=false
  const calls=[],failures=[]
  const reply=(response,data,status=200)=>{
    response.statusCode=status;response.setHeader('content-type','application/json')
    response.end(JSON.stringify(status===200?{data}:{error:{code:'SITE_AGENT_MODEL_UNAVAILABLE'}}))
  }
  const summary=(conversation)=>({id:conversation.id,title:conversation.title,updatedAt:conversation.updatedAt,
    activityVersion:conversation.activityVersion,readVersion:conversation.readVersion})
  const middleware={name:'mounted-chat-fixture-api',enforce:'pre',configureServer(server){
    server.middlewares.use(async(request,response,next)=>{
      const url=new URL(request.url,'http://fixture.test')
      if(url.pathname==='/api/site-agent/script.js'){
        response.setHeader('content-type','text/javascript');response.end(script);return
      }
      if(url.pathname.endsWith('/bootstrap')){
        response.setHeader('access-control-allow-origin',hostOrigin)
        reply(response,{installationPublicId:publicId,hostOrigin,frameOrigin,
          framePath:'/site-agent/embed/'+publicId,hostIdentity:true,assistantName:'Your Guy'});return
      }
      if(url.pathname.startsWith('/site-agent/embed/')){
        response.setHeader('content-type','text/html')
        response.end(await server.transformIndexHtml(request.url,'<!doctype html><html lang="en"><head>'
          +'<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
          +'<link rel="stylesheet" href="/src/styles.css?direct"></head><body><div id="root"></div>'
          +'<script type="module" src="/e2e/site-agent-mounted-chat/frame.tsx"></script></body></html>'));return
      }
      if(!url.pathname.startsWith('/api/site-agent/host/')){next();return}
      try{
        const chunks=[];for await(const part of request)chunks.push(part)
        const body=JSON.parse(Buffer.concat(chunks).toString()||'{}')
        const method=url.pathname.split('/').slice(5).join('/')
        assert.ok(request.headers['x-nessie-site-handoff']?.startsWith('nessie-site-host-v1.'))
        assert.equal(request.headers.cookie,undefined)
        calls.push({method})
        if(method==='config'){reply(response,{enabled:true,canTeach:false,hostOrigin,frameOrigin,assistantName:'Your Guy'});return}
        if(method==='page'){reply(response,{});return}
        if(method==='conversations/list'){
          if(failHistory){reply(response,null,503);return}
          reply(response,{conversations:conversations.map(summary),nextCursor:null,
            unreadCount:conversations.filter(c=>c.activityVersion>c.readVersion).length});return
        }
        if(method==='conversations/read'){
          const conversation=conversations.find(c=>c.id===body.conversationId);assert.ok(conversation)
          reply(response,{messages:conversation.messages,nextCursor:null,activityVersion:conversation.activityVersion,
            runningElsewhere:false,interrupted:false});return
        }
        if(method==='conversations/mark-read'){
          const conversation=conversations.find(c=>c.id===body.conversationId);assert.ok(conversation)
          conversation.readVersion=Math.min(body.throughVersion,conversation.activityVersion)
          reply(response,{readVersion:conversation.readVersion});return
        }
        if(method==='turns/start'){
          let conversation=conversations.find(c=>c.id===body.conversationId)
          if(!conversation){conversation={id:randomUUID(),title:body.text,updatedAt:new Date().toISOString(),
            activityVersion:0,readVersion:0,messages:[]};conversations.unshift(conversation)}
          conversation.messages.push({role:'user',content:body.text})
          running={id:randomUUID(),conversation,mode:body.text.includes('dialog')?'dialog':body.text.includes('card')?'card':'reply'}
          reply(response,{conversationId:conversation.id,turnId:running.id,status:'running'});return
        }
        if(method==='turns/round'){
          if(scenario==='inference-error'){reply(response,null,503);return}
          const {page}=body.input
          if(running.mode==='card' && body.roundIndex>0) assert.ok(JSON.stringify(body.input.result).includes('host_resource'),JSON.stringify(body.input.result))
          let answer={reply:'The synthetic task is complete.',turnState:'complete'}
          if(running.mode==='dialog'){
            if(body.roundIndex===0)answer={reply:'Reading the page.',action:{name:'page_inspect',arguments:{}}}
            else if(body.roundIndex===1){
              const control=body.input.result.value.controls.find(c=>c.name==='Open product dialog');assert.ok(control)
              answer={reply:'Opening the product dialog.',action:{name:'page_click',arguments:{ref:control.ref}}}
            } else {held.push(response);return}
          }
          if(running.mode==='card' && body.roundIndex===0){
            const capability=page.capabilities.find(c=>c.name==='inventory_propose_replenishment');assert.ok(capability)
            answer={reply:'Preparing a proposal for your review.',action:{name:'page_tool_execute',
              arguments:{ref:capability.ref,capabilityFingerprint:page.capabilityFingerprint,arguments:{}}}}
          }
          if(answer.reply){
            running.conversation.messages.push({role:'assistant',content:answer.reply})
            running.conversation.activityVersion+=1
          }
          reply(response,{answer:{...answer,pageEpoch:page.epoch,pageInstanceId:page.instanceId,
            observationId:randomUUID(),
            canTeach:false},actionDigest:answer.action?'a'.repeat(64):null,
            activityVersion:running.conversation.activityVersion});return
        }
        if(method==='turns/cards'){
          running.conversation.messages.push({role:'assistant',content:'',cards:body.cards})
          running.conversation.activityVersion+=1
          reply(response,{cards:body.cards,activityVersion:running.conversation.activityVersion});return
        }
        if(method==='turns/claim'||method==='turns/stop'){reply(response,{claimed:true,stopped:true});return}
        throw new Error('Unknown synthetic API method '+method)
      } catch(error){failures.push(error.message);reply(response,null,500)}
    })
  }}
  const server=await createServer({configFile:resolve(root,'vite.config.ts'),root,
    plugins:[middleware],define:{'import.meta.env.VITE_API_BASE_URL':JSON.stringify('')},
    optimizeDeps:{entries:['e2e/site-agent-mounted-chat/frame.tsx']},
    server:{host:'127.0.0.1',port:0,hmr:false},logLevel:'error'})
  await server.listen();frameOrigin='http://127.0.0.1:'+server.httpServer.address().port
  return {origin:frameOrigin,publicId,proposalId,card,calls,failures,
    setHostOrigin:(value)=>{hostOrigin=value},
    reset:(value)=>{
      for(const response of held)response.destroy()
      held=[];running=null;scenario=value;failHistory=value==='history-error';calls.length=0;failures.length=0
      conversations=value==='history'||value==='unread'?[{id:randomUUID(),title:'Synthetic earlier chat',
        updatedAt:new Date().toISOString(),activityVersion:2,readVersion:value==='unread'?0:2,
        messages:[{role:'user',content:'An earlier request.'},{role:'assistant',content:'An earlier reply.'}]}]:[]
    },
    recoverHistory:()=>{failHistory=false},
    close:async()=>{for(const response of held)response.destroy();await server.close()},
  }
}
