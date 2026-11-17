import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import {adminUrl,startAdmin} from '../connected-mail/servers.mjs'
import {REPO_ROOT} from '../navigation/lib/config.mjs'
const artifacts=process.env.NESSIE_IDENTITY_READER_ARTIFACTS_DIR
  ||resolve(REPO_ROOT,'e2e/screenshots/computer-identity-labels')
await mkdir(artifacts,{recursive:true})
const server=await startAdmin()
const browser=withShellBoot(await chromium.launch({headless:true}))
try {
  for(const width of [390,1280]) {
    const context=await browser.newContext({viewport:{width,height:900},locale:'en-GB'})
    const page=await context.newPage();const errors=[]
    page.on('pageerror',error=>errors.push(error.message))
    await page.goto(adminUrl+'/e2e/computers-home/index.html?state=some&tab=computers&identity=unavailable&help=0')
    await page.getByText('Shared by Unknown user',{exact:true}).filter({visible:true}).first().waitFor()
    await page.screenshot({path:resolve(artifacts,`owner-unavailable-${width}.png`),fullPage:true})
    await page.goto(adminUrl+'/e2e/computers-home/index.html?page=computer&tab=sessions&identity=unavailable')
    await page.getByText('ticket work under Unknown user’s standing access',{exact:false}).waitFor()
    assert.doesNotMatch(await page.locator('main').innerText(),/ticket work under (?:null|Ondrej)/)
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true)
    await page.screenshot({path:resolve(artifacts,`ticket-author-unavailable-${width}.png`),fullPage:true})
    assert.deepEqual(errors,[]);await context.close()
  }
  console.log('Computer unavailable identity labels passed at390/1280')
} finally {await browser.close();await server.stop()}
