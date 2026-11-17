import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import {createCommsFixtures} from './fixtures.mjs'
import {createCommsPage} from './page.mjs'
import {adminUrl,startAdmin,warmAdmin} from '../connected-mail/servers.mjs'
const artifacts=resolve(process.env.NESSIE_IDENTITY_READER_ARTIFACTS_DIR||'e2e/screenshots/comms-identity-labels')
await mkdir(artifacts,{recursive:true})
const server=await startAdmin()
const browser=withShellBoot(await chromium.launch({headless:true}))
try {
  await warmAdmin(browser,'/comms/dashboard')
  for(const width of [390,1280]) {
    const base=createCommsFixtures()
    const fixture={respond:(route,request)=>['/api/comms/newsletter/forms','/api/comms/contact-forms']
      .includes(new URL(request.url()).pathname)
      ?route.fulfill({contentType:'application/json',body:JSON.stringify({data:{forms:[]}})})
      :base.respond({fulfill:answer=>{
      if(!answer.contentType?.includes('application/json'))return route.fulfill(answer)
      const response=JSON.parse(answer.body)
      const path=new URL(request.url()).pathname
      if(path==='/api/comms/overview/queue')response.data.rows[0].assignee={userId:base.ids.colleague,label:null}
      if(path==='/api/comms/overview/team')response.data.members[1].label=null
      if(path==='/api/comms/assignees')response.data.assignees[1].displayName=null
      if(path.endsWith('/grant-candidates'))response.data.users[0].displayName=null
      if(path.endsWith('/grants'))for(const grant of response.data.grants)grant.displayName=null
      if(path===`/api/comms/conversations/${base.ids.conversation}`){
        response.data.conversation.assignedUserId=base.ids.offlineColleague
        response.data.conversation.assignedUserLabel=null
      }
      return route.fulfill({...answer,body:JSON.stringify(response)})
    }},request)}
    const {context,page}=await createCommsPage(browser,fixture,width,900)
    const errors=[];page.on('pageerror',error=>errors.push(error.message))
    await page.goto(adminUrl+'/comms/dashboard')
    await page.getByText('Unknown user',{exact:true}).first().waitFor().catch(async error=>{
      await page.screenshot({path:resolve(artifacts,'failure.png'),fullPage:true})
      console.log(await page.locator('body').innerText(),errors)
      throw error
    })
    await page.screenshot({path:resolve(artifacts,`dashboard-${width}.png`),fullPage:true})
    const members=page.locator('section[aria-labelledby="comms-dashboard-members"]')
    await members.getByText('Unknown user',{exact:true}).waitFor()
    await members.scrollIntoViewIfNeeded()
    await page.screenshot({path:resolve(artifacts,`team-members-${width}.png`),fullPage:true})
    await page.goto(adminUrl+'/comms/conversations/'+base.ids.conversation)
    await page.getByRole('button',{name:'Assignee: Unknown user',exact:true}).waitFor()
    await page.getByRole('button',{name:'Assignee: Unknown user',exact:true}).click()
    await page.getByRole('menuitemradio',{name:/Unknown user/}).waitFor()
    await page.screenshot({path:resolve(artifacts,`assignee-${width}.png`),fullPage:true})
    await page.keyboard.press('Escape')
    await page.goto(adminUrl+'/comms/accounts/'+base.ids.endpoint)
    await page.getByText('Unknown user',{exact:true}).first().waitFor()
    await page.screenshot({path:resolve(artifacts,`channel-people-${width}.png`),fullPage:true})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    assert.deepEqual(errors,[])
    await context.close()
  }
  console.log('Canonical unavailable Clients labels passed at390/1280')
}finally{await browser.close();if(server)await server.stop()}
