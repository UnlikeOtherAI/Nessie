import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { ToolFeedbackPage } from '../../src/pages/admin/ToolFeedbackPage'
import { AdminSectionLinks } from '../../src/layouts/admin-shell/AdminSectionLinks'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { shellBootFixture } from '../navigation/shell-boot-fixture.mjs'
import { useTeamContentContext } from '../../src/providers/useTeamContentContext'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import { requestUrl } from '../support/request-url'
import type { ReactNode } from 'react'
import type { MeResponse, SystemToolFeedbackReport } from '@nessie/schemas'
import '../../src/styles.css'
const params = new URLSearchParams(location.search)
const superAdmin = params.get('superAdmin') !== '0'
const role = params.get('role') ?? 'owner'
const id = (n: number) => `70000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const sample: SystemToolFeedbackReport = {
 id:id(1),organizationId:id(2),teamId:id(3),agentId:id(4),userId:id(5),runId:id(6),voiceSessionId:null,
 title:'App connection instructions did not name the next step', expected:'The app search result should explain the connection procedure.',
 discovered:'Use app_connect_request after app_search.',effort:'Four extra catalogue lookups.',tools:['app_search'],suggestedFix:undefined,
 createdAt:'2026-10-12T10:00:00Z',embeddingStatus:'indexed',embeddingModel:'fixture',similarity:null,
}
const rows = [sample,...Array.from({length:26},(_,i)=>({...sample,id:id(i+10),title:`Connection procedure issue ${i+1}`,
 createdAt:new Date(Date.parse(sample.createdAt)+i*1000).toISOString(),similarity:0.89,
 tools:i===25?['connector_instance_probe']:['app_search'],embeddingStatus:i===25?'failed' as const:'indexed' as const}))]
const calls: string[]=[]
window.localStorage.setItem('nessie.admin.token', 'tool-feedback-e2e')
window.localStorage.setItem('nessie.admin.token-mode', JSON.stringify({mode:'imported',token:'tool-feedback-e2e'}))
window.fetch = async (input) => {
  const url = new URL(requestUrl(input), window.location.origin)
  if (url.pathname === '/api/shell/boot') {
    // Boot carries the account this same stub answers `/api/auth/me` with.
    const session = await (await window.fetch('/api/auth/me')).json() as { data: MeResponse }
    return Response.json({ data: shellBootFixture(session.data) })
  }
  if (url.pathname === '/api/auth/me') {
    return Response.json({ data: {
      auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local-bootstrap' },
      context: {
        bootstrapMode: false,
        organizationId: '70000000-0000-4000-8000-000000000001',
        projectId: '70000000-0000-4000-8000-000000000009',
        teamId: '70000000-0000-4000-8000-000000000002',
      },
      session: { issuedAt: '2026-10-05T00:00:00.000Z', sessionId: 'tool-feedback-e2e' },
      user: {
        displayName: 'Fixture member',
        email: 'fixture@example.test',
        id: '70000000-0000-4000-8000-000000000003',
        roleIds: [role],
        superAdmin,
      },
    } })
  }
  if(url.pathname==='/api/organizations/current')return Response.json({data:{id:id(2),name:'Fixture',administration:{status:'allowed'}}})
  if(url.pathname.startsWith('/api/ops/tool-feedback')) {
    calls.push(url.pathname+url.search)
    if(!superAdmin)return Response.json({error:{code:'FORBIDDEN',message:'Forbidden'}},{status:403})
    if(params.get('error')==='1')return Response.json({error:{code:'FAILED',message:'Unavailable'}},{status:500})
    const reportId=url.pathname.split('/')[4]
    if(reportId)return Response.json({data:rows.find(row=>row.id===reportId)})
    let reports=params.get('empty')==='1'?[]:[...rows]
    const anchor=url.searchParams.get('similarTo')
    if(anchor)reports=reports.filter(row=>row.id!==anchor&&row.embeddingStatus==='indexed')
    const q=url.searchParams.get('query')?.toLowerCase()
    if(q)reports=reports.filter(row=>row.title.toLowerCase().includes(q))
    const tool=url.searchParams.get('tool')
    if(tool)reports=reports.filter(row=>row.tools.includes(tool))
    const status=url.searchParams.get('status')
    if(status&&status!=='all')reports=reports.filter(row=>row.embeddingStatus===status)
    const sort=url.searchParams.get('sort')
    reports.sort((a,b)=>sort==='oldest'?a.createdAt.localeCompare(b.createdAt):sort==='similarity'?(b.similarity??0)-(a.similarity??0):b.createdAt.localeCompare(a.createdAt))
    const total=reports.length,limit=Number(url.searchParams.get('limit')??25),page=Number(url.searchParams.get('page')??1)
    return Response.json({data:{reports:reports.slice((page-1)*limit,page*limit),total,semanticAvailable:true}})
  }
  return Response.json({ data: [] })
}


const Ready=({children}:{children:ReactNode})=>useTeamContentContext().key?<>{children}</>:null
const framed=(body:ReactNode)=><LocalBackProvider><main className="h-screen bg-[color:var(--main)] text-[color:var(--tx)]">{body}</main></LocalBackProvider>
const router=createMemoryRouter([
 {path:'/admin/advanced/tools',element:framed(<AdminSectionLinks />)},
 {path:'/admin/advanced/tool-feedback',element:framed(<ToolFeedbackPage />)},
 {path:'/admin/advanced/tool-feedback/:reportId',element:framed(<ToolFeedbackPage />)},
 {path:'/admin',element:<p>Admin</p>},
],{initialEntries:[params.get('at')??'/admin/advanced/tools']})
Object.assign(window,{__feedbackRouter:router,__feedbackCalls:calls})
await initializeLocalization()
const root=document.getElementById('root')
if(!root)throw Error('Missing root')
createRoot(root).render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
 <AuthSessionProvider><ApiClientProvider client={createApiClient({baseUrl:'',token:'tool-feedback-e2e'})}>
 <Ready><RouterProvider router={router}/></Ready></ApiClientProvider></AuthSessionProvider></QueryClientProvider>)
