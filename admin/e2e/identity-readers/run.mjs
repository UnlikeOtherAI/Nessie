import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import {adminUrl,startAdmin,warmAdmin} from '../connected-mail/servers.mjs'
import {createTransferFixture} from '../private-mailbox-transfer/fixtures.mjs'
const artifacts=resolve(process.env.NESSIE_IDENTITY_READER_ARTIFACTS_DIR || 'e2e/screenshots/identity-readers')
await mkdir(artifacts,{recursive:true})
const server=await startAdmin()
const browser=withShellBoot(await chromium.launch({headless:true,...(process.env.CHROMIUM_PATH
  ? {executablePath:process.env.CHROMIUM_PATH}:{})}))
try {
  await warmAdmin(browser,'/settings/accounts')
  for (const width of [390,1280]) {
    const fixture=createTransferFixture({unknownIdentity:true})
    const context=await browser.newContext({viewport:{width,height:900},locale:'en-GB'})
    await context.addInitScript(()=>localStorage.setItem('nessie.admin.token','identity-reader-e2e'))
    await context.route('**/api/**',(route,request)=>fixture.respond(route,request))
    const page=await context.newPage()
    const errors=[]
    page.on('pageerror',error=>{errors.push(error.message);console.log('Page error:',error.message)})
    await page.goto(`${adminUrl}/settings/accounts/mailbox:${fixture.id}`,{timeout:120000})
    await page.getByRole('button',{name:'Transfer mailbox',exact:true}).click({timeout:30000})
    const dialog=page.getByRole('dialog',{name:'Transfer jakub@example.test'})
    await dialog.getByPlaceholder('Search people').fill('Unknown')
    await dialog.getByRole('button',{name:/Unknown user/}).click()
    await dialog.getByRole('alert').filter({hasText:'Choose someone you can identify.'}).waitFor()
    assert.equal(await dialog.getByRole('button',{name:'Transfer',exact:true}).isDisabled(),true)
    await page.screenshot({path:resolve(artifacts,`unknown-recipient-${width}.png`),fullPage:true})
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    await dialog.getByRole('button',{name:'Cancel',exact:true}).click()
    assert.equal(fixture.requests.length,0)
    assert.deepEqual(errors,[])
    await context.close()
    const publicContext=await browser.newContext({viewport:{width,height:900},locale:'en-GB'})
    const preview=await publicContext.newPage()
    const previewErrors=[]
    preview.on('pageerror',error=>previewErrors.push(error.message))
    const screens=[
      ['contact-public','/contact/c0000000-0000-4000-8000-000000000001','Write to Acme Coffee'],
      ['contact-embed','/comms/contact-forms/c0000000-0000-4000-8000-000000000001?tab=embed','Embed code'],
      ['signup-public','/newsletter/subscribe/80000000-0000-4000-8000-000000000001','Get the Acme Coffee letter'],
      ['signup-embed','/comms/newsletter/forms/80000000-0000-4000-8000-000000000001?tab=embed','Embed code'],
    ]
    for (const [name,path,heading] of screens) {
      await preview.goto(`${adminUrl}/e2e/newsletter/index.html?path=${encodeURIComponent(path)}`,{timeout:120000})
      await preview.getByRole('heading',{name:heading,exact:true}).first().waitFor()
      await preview.waitForFunction(()=>[...document.querySelectorAll('iframe[srcdoc]')]
        .every(frame=>frame.contentDocument?.readyState==='complete'))
      await preview.screenshot({path:resolve(artifacts,`${name}-${width}.png`),fullPage:true})
      assert.equal(await preview.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
    }
    assert.deepEqual(previewErrors,[])
    await publicContext.close()
  }
  console.log(`Identity reader unknown-recipient journeys passed: ${artifacts}`)
} finally {await browser.close();if(server) await server.stop()}
