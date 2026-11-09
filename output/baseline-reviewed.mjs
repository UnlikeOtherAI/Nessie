import { mkdir } from 'node:fs/promises';
import { startAdmin, stopProcess } from '../../admin/e2e/navigation/lib/servers.mjs';
import { launchBrowser } from '../../admin/e2e/navigation/lib/browser.mjs';
import { ADMIN_URL } from '../../admin/e2e/navigation/lib/config.mjs';
const output='C:/Users/ondre/.nessie/testing/github-ci/before';
await mkdir(output,{recursive:true});
const admin=await startAdmin({reuseExisting:false});
const browser=await launchBrowser();
try {for(const width of [1280,390]){const page=await browser.newPage({viewport:{width,height:900},locale:'en-GB',isMobile:width===390,hasTouch:width===390});
page.on('pageerror',e=>console.error(String(e)));
for(const [state,query] of [['disconnected','ci=disconnected&state=first'],['connected','ci=ready']]){
await page.goto(ADMIN_URL+'/e2e/dev/index.html?dashboard=full&page=ci&'+query,{timeout:120000});
await page.getByTestId('failing-ci-page').waitFor();
if(state==='connected')await page.locator('.ci-pull-link').waitFor();else await page.getByText('No computers connected.',{exact:false}).waitFor();
await page.screenshot({path:output+'/ci-'+state+'-'+width+'.png',fullPage:true,animations:'disabled'});}
await page.close();}console.log('Baseline captures completed');}finally{await browser.close();await stopProcess(admin);}