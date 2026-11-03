import type { ResourceControl, SiteAgentHostResourceReference, SiteAgentHostResourceResult } from './resource-contract.js'

/** Bounded reads queue behind four requests; an explicit open takes the next available slot. */
export const createFrameResources = (send: (value: ResourceControl) => void, available: () => boolean) => {
  type Item={action:'resolve'|'open';reference:SiteAgentHostResourceReference;sent:boolean
    timer?:ReturnType<typeof setTimeout>;finish:(result:SiteAgentHostResourceResult,cancel?:boolean)=>void}
  const pending=new Map<string,Item>()
  let inFlight=0,disposed=false,suspending=false
  const pump=()=>{
    if(disposed || suspending || !available()) return
    const queued=[...pending.entries()].filter(([,item])=>!item.sent)
      .sort(([,a],[,b])=>Number(b.action==='open')-Number(a.action==='open'))
    for(const [requestId,item] of queued) {
      if(inFlight>=4) break
      item.sent=true;inFlight+=1
      item.timer=setTimeout(()=>item.finish({status:'unavailable'},true),15_000)
      send({type:'resource-request',requestId,action:item.action,reference:item.reference})
    }
  }
  const request=(action:'resolve'|'open',reference:SiteAgentHostResourceReference,signal:AbortSignal)=>{
    if(disposed || !available() || signal.aborted || pending.size>=512)
      return Promise.resolve({status:'unavailable'} as const)
    const requestId=crypto.randomUUID()
    return new Promise<SiteAgentHostResourceResult>((resolve)=>{
      const cancel=()=>item.finish({status:'unavailable'},true)
      const item:Item={action,reference,sent:false,finish:(result,cancelled=false)=>{
        if(!pending.has(requestId)) return
        if(cancelled && item.sent) send({type:'resource-cancel',requestId})
        clearTimeout(item.timer);signal.removeEventListener('abort',cancel);pending.delete(requestId)
        if(item.sent) inFlight-=1
        resolve(result);queueMicrotask(pump)
      }}
      pending.set(requestId,item);signal.addEventListener('abort',cancel,{once:true});pump()
    })
  }
  const suspend=()=>{
    suspending=true
    for(const item of [...pending.values()]) item.finish({status:'unavailable'},true)
    suspending=false
  }
  return {
    resolve:(reference:SiteAgentHostResourceReference,signal:AbortSignal)=>request('resolve',reference,signal),
    open:(reference:SiteAgentHostResourceReference,signal:AbortSignal)=>request('open',reference,signal),
    receive:(message:ResourceControl)=>{
      if(message.type!=='resource-result') return false
      pending.get(message.requestId)?.finish(message.result);return true
    },
    suspend,
    dispose:()=>{disposed=true;suspend()},
  }
}
