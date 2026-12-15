import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { WsServerMessageSchema } from '@nessie/schemas'
import { ADMIN_URL } from '../navigation/lib/config.mjs'
import { launchBrowser } from '../navigation/lib/browser.mjs'
import { startAdmin, stopProcess } from '../navigation/lib/servers.mjs'
import { installDocumentFixtures, plainId, spaceId, projectId } from '../document-reader/fixtures.mjs'

const output = process.env.KNOWLEDGE_IDENTITY_EVIDENCE_DIR
if (!output) throw new Error('Set KNOWLEDGE_IDENTITY_EVIDENCE_DIR outside the checkout')
const baseline = process.env.KNOWLEDGE_IDENTITY_BASELINE === '1'
const revision = baseline ? 'before' : 'after'
const humanId = '98000000-0000-4000-8000-000000000001'
const agentId = '99000000-0000-4000-8000-000000000001'
const unknownId = '97000000-0000-4000-8000-000000000001'
const at = '2026-10-22T12:00:00.000Z'
const snapshot = (await readFile(new URL('../../test/fixtures/q3-forecast.icalc', import.meta.url))).toString('base64')
await mkdir(output, { recursive: true })
const server = await startAdmin({ reuseExisting: false })
const browser = await launchBrowser()
const results = []
try {
  assert.ok((await (await fetch(ADMIN_URL)).text()).includes('@vite/client'))
  for (const width of [1280,390]) {
    const context = await browser.newContext({ viewport: { width,height:900 }, hasTouch:width<1024 })
    const fixture = await installDocumentFixtures(context, { liveUpdates:true,projectDocuments:true })
    const sheet = fixture.documentFixture.listedPages.find(row=>row.id===plainId)
    Object.assign(sheet,{kind:'spreadsheet',title:'Q3 Forecast',parentPageId:null})
    const person = { id:humanId,uoaSub:'uoa-knowledge-human',displayName:'Dana Rivera',email:null,
      role:'member',createdAt:at,updatedAt:at,channelIds:[] }
    const state = { users:[person], agent:{id:agentId,name:'Forecast Assistant',role:'Forecasts',status:'idle',
      visibility:'team',lastActivityAt:at,todosEnabled:false,createdAt:at,updatedAt:at,channelIds:[]},
      members:[{userId:humanId,displayName:person.displayName,email:null,role:'member'},
        {userId:unknownId,displayName:null,email:null,role:'member'}] }
    const reads = []
    await context.route('**/api/**', route=>{
      const path = new URL(route.request().url()).pathname
      reads.push(path)
      const json = data=>route.fulfill({json:{data}})
      if(path==='/api/v1/identity/users') return json(state.users)
      if(path==='/api/v1/identity/users/by-subject/uoa-knowledge-human') return state.users.length ? json(state.users[0])
        : route.fulfill({status:404,json:{error:{code:'NOT_FOUND',message:'Person not found'}}})
      if(path==='/api/v1/agents') return json(state.agent?[state.agent]:[])
      if(path===`/api/v1/agents/${agentId}`) return state.agent ? json(state.agent)
        : route.fulfill({status:404,json:{error:{code:'NOT_FOUND',message:'Agent not found'}}})
      if(path===`/api/v1/tasks/projects/${projectId}/members`) return json(state.members)
      if(path===`/api/v1/knowledge/pages/${plainId}/info`) return json({id:plainId,title:sheet.title,
        target:'page',kind:'spreadsheet',mime:null,sizeBytes:'64',storageBytes:'64',retainedVersions:1,
        truncated:false,counts:{folders:0,documents:0,files:0,spreadsheets:1},
        indexing:{indexed:0,pending:0,notIndexed:1},createdBy:fixture.ids.user,createdAt:at,updatedAt:at,
        home:{spaceId,spaceName:fixture.documentFixture.visibleSpace.name,rootKind:'project',projectId,
          projectName:'Hotel operations',ownerAgentId:null,parentPath:[]},
        access:{mode:'project',projectId,projectName:'Hotel operations',memberCount:state.members.length},taskId:null})
      if(path===`/api/v1/knowledge/pages/${plainId}/spreadsheet`) return json({pageId:plainId,
        engineVersion:'0.8.3',headSeq:0,revision:1,title:'Q3 Forecast',batches:[],
        sheets:[{index:0,name:'Sheet1',color:null,hidden:false}],snapshot:{bytes:snapshot,seq:0},
        viewer:{canWrite:true,actor:{id:fixture.ids.user,type:'user',displayName:'Alex',color:'#2563eb'}}})
      if(path.endsWith('/spreadsheet/ops')) return json({batches:[],headSeq:0,hasMore:false})
      if(path.endsWith('/spreadsheet/filters/0')) return json({sheet:0,filter:null})
      if(path.endsWith('/presence')) return json({})
      return route.fallback()
    })
    // Keep one genuine fetch/SSE reader open. Only the transport boundary is synthetic.
    await context.addInitScript(()=>{
      const original = window.fetch.bind(window)
      window.__knowledgeIdentity = { controllers:[],sent:0,connections:0 }
      window.fetch = (input,init)=>{
        const url = String(input instanceof Request ? input.url : input)
        if(!/\/api\/v1\/knowledge\/pages\/[^/]+\/live\?/.test(url)) return original(input,init)
        window.__knowledgeIdentity.connections++
        return Promise.resolve(new Response(new ReadableStream({start(controller){
          window.__knowledgeIdentity.controllers.push(controller)
          controller.enqueue(new TextEncoder().encode(': connected\n\n'))
        }}),{status:200,headers:{'Content-Type':'text/event-stream'}}))
      }
    })
    const sockets = new Set()
    await context.routeWebSocket('**/api/v1/messaging/activity*',socket=>{
      sockets.add(socket)
      socket.onClose(()=>sockets.delete(socket))
      socket.onMessage(raw=>{
        const message=JSON.parse(String(raw))
        if(message.type==='set_subscriptions') socket.send(JSON.stringify({
          type:'subscribed',scopes:message.scopes,snapshot:{agents:[]},
        }))
        if(message.type==='ping') socket.send(JSON.stringify({type:'pong',ts:new Date().toISOString()}))
      })
    })
    const publish = data=>{for(const socket of sockets) socket.send(JSON.stringify({
      ...WsServerMessageSchema.parse({type:'event',event:'directory.updated',data,ts:new Date().toISOString()})}))}
    const page = await context.newPage()
    page.setDefaultTimeout(10_000)
    page.setDefaultNavigationTimeout(120_000)
    const errors=[]
    const consoleErrors=[]
    page.on('console',message=>{if(message.type()==='error') consoleErrors.push(message.text())})
    page.on('pageerror',error=>errors.push(String(error)))
    const capture = async name=>{
      await page.bringToFront();await page.waitForTimeout(400)
      await page.screenshot({path:resolve(output,`${revision}-${width}-${name}.png`),
        fullPage:true,animations:'disabled'})
      console.log(`Captured ${revision} ${width} ${name}`)
    }
    const tags=page.getByTestId('spreadsheet-peer-tag')
    const expectName=async name=>{
      await page.getByTestId('collab-presence-strip').getByTitle(name).first().waitFor()
      await tags.filter({hasText:name}).waitFor()
    }
    try {
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?pageId=${plainId}&view=tree`)
      await page.getByTestId('spreadsheet-pane').waitFor()
      await page.locator('.ic-worksheet-sheet-container').waitFor()
      await page.waitForFunction(()=>window.__knowledgeIdentity.controllers.length>0)
      await page.evaluate(({humanId,agentId,pageId})=>{
        for(const [id,type,displayName,row,color] of [[humanId,'user','Dana Rivera',4,'#2563eb'],
          [agentId,'agent','Forecast Assistant',7,'#d97706']]) {
          const data={pageId,clientId:`stationary-${type}`,actor:{id,type,displayName,color},sheet:0,
            sheetName:'Sheet1',selection:{r0:row,c0:1,r1:row,c1:1},cursor:{r:row,c:1},
            draft:null,ts:new Date().toISOString()}
          const bytes=new TextEncoder().encode(`event: sheet.presence\ndata: ${JSON.stringify(data)}\n\n`)
          for(const controller of window.__knowledgeIdentity.controllers) controller.enqueue(bytes)
          window.__knowledgeIdentity.sent++
        }
      },{humanId,agentId,pageId:plainId})
      await expectName('Dana Rivera');await expectName('Forecast Assistant')
      state.users[0]={...person,displayName:'Dana Marin'}
      publish({kind:'person',id:person.uoaSub})
      if(baseline) await page.waitForTimeout(350)
      else await expectName('Dana Marin')
      await capture('stationary-person-renamed')
      state.agent={...state.agent,name:'Forecast Planner'}
      publish({kind:'agent',id:agentId})
      if(baseline) await page.waitForTimeout(350)
      else await expectName('Forecast Planner')
      await capture('stationary-agent-renamed')
      state.users[0]={...person,displayName:null}
      publish({kind:'person',id:person.uoaSub})
      if(baseline) await page.waitForTimeout(350)
      else await expectName('Unknown user')
      await capture('stationary-person-unknown')
      state.users=[]
      publish({kind:'person',id:person.uoaSub})
      if(baseline) await page.waitForTimeout(350)
      else await expectName(humanId.slice(0,8))
      await capture('stationary-person-removed')
      state.agent=null
      publish({kind:'agent',id:agentId})
      if(baseline) await page.waitForTimeout(350)
      else await expectName(agentId.slice(0,8))
      await capture('stationary-agent-removed')
      assert.equal(await page.evaluate(()=>window.__knowledgeIdentity.sent),2,
        'No subsequent peer cursor frame was sent')
      // An independent access readout journey starts with a named project member and a current null-name member.
      state.users=[person]
      await page.goto(`${ADMIN_URL}/knowledge-base/spaces/${spaceId}?view=tree`)
      const row=page.locator(`[data-finder-row="${plainId}"]:visible`).first()
      await row.click({button:'right'})
      await page.getByRole('menuitem',{name:'Get Info'}).click()
      await page.getByTestId('get-info-list').waitFor()
      await capture('project-get-info-entry')
      await page.getByRole('dialog').getByRole('button',{name:'Sharing'}).click()
      await page.getByTestId('access-readout-headline').waitFor()
      if(!baseline) await page.getByRole('dialog').getByText('Unknown user',{exact:true}).waitFor()
      await capture('project-access-null-member')
      state.users[0]={...person,displayName:'Dana Marin'}
      state.members[0]={...state.members[0],displayName:'Dana Marin'}
      publish({kind:'person',id:person.uoaSub})
      if(baseline) await page.waitForTimeout(350)
      else await page.getByRole('dialog').getByText('Dana Marin',{exact:true}).waitFor()
      await capture('project-access-member-renamed')
      if(!baseline) assert.deepEqual(errors,[])
      results.push({width,revision,errors,stationaryPresenceFrames:2,
        exactReads:reads.filter(path=>/by-subject|\/agents\//.test(path))})
    } catch(error) {
      await capture('failure').catch(()=>undefined)
      await writeFile(resolve(output,`${revision}-${width}-failure.json`),JSON.stringify({
        error:String(error),stack:error.stack,
        errors,consoleErrors,tags:await tags.allTextContents(),
        tiles:await page.getByTestId('collab-presence-strip').locator('[title]')
          .evaluateAll(rows=>rows.map(row=>row.title)),
        body:await page.locator('body').innerText(),reads},null,2))
      throw error
    } finally {await context.close()}
  }
  await writeFile(resolve(output,`${revision}-results.json`),JSON.stringify(results,null,2))
} finally {await browser.close();await stopProcess(server)}
