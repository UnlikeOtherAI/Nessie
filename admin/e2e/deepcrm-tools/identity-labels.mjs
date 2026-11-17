import assert from 'node:assert/strict'
import {mkdir} from 'node:fs/promises'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import { withShellBoot } from '../navigation/lib/shell-boot-composer.mjs'
import {startAdmin} from '../connected-mail/servers.mjs'
import {openScenario,VIEWPORTS,assertNoSidewaysScroll} from './helpers.mjs'

const artifacts=resolve(process.env.NESSIE_IDENTITY_READER_ARTIFACTS_DIR||'e2e/screenshots/deepcrm-identity-labels')
await mkdir(artifacts,{recursive:true})
const server=await startAdmin()
const browser=withShellBoot(await chromium.launch({headless:true}))
try {
  for(const viewport of VIEWPORTS) {
    const {page,close}=await openScenario(browser,viewport,'scenario=approvals&viewer=admin&labels=unavailable')
    const card=page.locator('[data-case="merge-pending"]')
    await card.getByText('Sales Assistant · asked by someone · in DeepCRM for this team',{exact:true}).waitFor()
    await card.getByTestId('deep-crm-approval-approve').waitFor()
    assert.equal(await card.getByTestId('deep-crm-approval-approve').isEnabled(),true)
    await card.scrollIntoViewIfNeeded()
    await assertNoSidewaysScroll(page,'unavailable canonical requester')
    await page.screenshot({path:resolve(artifacts,`approval-${viewport.width}.png`)})
    await close('unavailable canonical requester')
    const outage=await openScenario(browser,viewport,'scenario=approvals&viewer=admin&approvalOutage=true')
    const unavailable=outage.page.locator('[data-case="merge-pending"]')
    await unavailable.getByRole('button',{name:'Retry',exact:true}).waitFor()
    assert.equal(await unavailable.getByTestId('deep-crm-approval-approve').count(),0)
    await unavailable.scrollIntoViewIfNeeded()
    await assertNoSidewaysScroll(outage.page,'canonical directory outage')
    await outage.page.screenshot({path:resolve(artifacts,`outage-${viewport.width}.png`)})
    await unavailable.getByRole('button',{name:'Retry',exact:true}).click()
    await unavailable.getByTestId('deep-crm-approval-approve').waitFor()
    await outage.close('canonical directory retry')
  }
  console.log('DeepCRM unavailable canonical labels passed at390/1280')
}finally{await browser.close();if(server)await server.stop()}
