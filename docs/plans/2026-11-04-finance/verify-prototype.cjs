// Local, headless review of the WF prototype. This is not a production app test.
// WF_CLI_ROOT points at the Wireframes repository's cli directory.
// WF_PREVIEW_URL is the running `wf serve --platform all` URL.
// WF_EVIDENCE_DIR is outside the checkout on the verification host.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash}=require('node:crypto');
const { createRequire } = require('node:module');
const wfRequire = createRequire(path.join(process.env.WF_CLI_ROOT, 'package.json'));
const { chromium } = wfRequire('playwright');
const yaml = wfRequire('js-yaml');
const base = process.env.WF_PREVIEW_URL || 'http://127.0.0.1:6415';
const out = process.env.WF_EVIDENCE_DIR;
assert(out, 'WF_EVIDENCE_DIR is required');
const sitemap = yaml.load(fs.readFileSync(path.join(__dirname, 'wireframes/sitemap.yaml'), 'utf8'));
const quick = process.argv.includes('--quick');
const screenshotsOnly = process.argv.includes('--screenshots-only');
const selectedPages = process.env.WF_REVIEW_ROUTE_IDS?.split(',').map(id => id.trim());
const captureIds=process.env.WF_CAPTURE_MANIFEST?new Set(JSON.parse(fs.readFileSync(process.env.WF_CAPTURE_MANIFEST,'utf8')).captureIds):null;
const errors = [];
const results = [];
const screenshots = [];
const smokePages = ['overview', 'receipts', 'receipt_review', 'transaction', 'invoice_new', 'analysis_chart', 'agent_request', 'preferences'];
const urlFor = id => `${base}/${id.startsWith('m_') ? 'mobile/' + id + '_mobile' : 'web/' + id}.html`;
const failure = (id, error) => { const finding = { id, message: String(error.message || error) }; errors.push(finding); console.log(JSON.stringify(finding)); };
fs.mkdirSync(out, { recursive: true });

async function open(page, id, reset = false) {
  await page.goto(urlFor(id), { waitUntil: 'load' });
  if (reset) {
    await page.evaluate(() => sessionStorage.clear());
    await page.reload({ waitUntil: 'load' });
  }
  await page.waitForFunction(expected => window.WF_RUNTIME_CONTEXT?.routeId === expected, id);
}

async function inspect(page, id) {
  const shape = await page.evaluate(() => {
    const root = document.querySelector('.wf-page');
    const heading = document.querySelector('h1');
    const main = document.querySelector('.wf-role-main');
    const side = document.querySelector('.wf-role-sidebar');
    return {
      width: innerWidth,
      scroll: document.documentElement.scrollWidth,
      heading: heading?.textContent,
      mainX: main?.getBoundingClientRect().x,
      mainY: main?.getBoundingClientRect().y,
      sideRight: side?.getBoundingClientRect().right,
      sideY: side?.getBoundingClientRect().y,
      errors: /Validation errors|Unknown component|Missing route/.test(root?.innerText || ''),
      missingImages: [...document.querySelectorAll('img')].filter(img => !img.complete || img.naturalWidth === 0).map(img => img.getAttribute('src')),
    };
  });
  assert(shape.heading, 'Page has no visible heading');
  assert(!shape.errors, 'WF error rendered');
  assert(!shape.missingImages.length, `Unloaded image assets: ${shape.missingImages.join(', ')}`);
  assert(shape.scroll <= shape.width + 2, `Horizontal overflow: ${shape.scroll}px at ${shape.width}px`);
  if (shape.sideRight) {
    assert(shape.mainX >= shape.sideRight - 2, 'Main content is below the sidebar, rather than alongside it');
    assert(Math.abs(shape.mainY - shape.sideY) <= 2, 'Sidebar and page do not share the same top edge');
  }
  return shape;
}

async function edges(page) {
  return page.evaluate(() => [...document.querySelectorAll('[data-wf-interactions],a[data-wf-route-target]')]
    .filter(el => el.getBoundingClientRect().width > 0 && el.getBoundingClientRect().height > 0)
    .filter(el => !el.closest('[data-wf-pane-collapsed="true"]'))
    .map((el, index) => {
      const actions = JSON.parse(el.getAttribute('data-wf-interactions') || '[]');
      const target = actions.find(a => a.type === 'navigation')?.targetRoute || el.getAttribute('data-wf-route-target');
      const overlay = actions.find(a => a.type === 'open_overlay')?.targetOverlay;
      el.setAttribute('data-review-click', String(index));
      return { index, id: el.id, target, overlay, label: el.textContent.trim().slice(0, 80), chrome: !!el.closest('#navigation,#prototype,#team,#mobile_menu') };
    }).filter(edge => edge.target || edge.overlay));
}

async function survey(browser, mobile, shard=0, shards=1) {
  const context = await browser.newContext({ viewport: { width: mobile ? 390 : 1280, height: mobile ? 844 : 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => failure('browser', e));
  const shared = new Set();
  const routes = sitemap.routes.filter(r => r.id.startsWith('m_') === mobile)
    .filter(r => !selectedPages || selectedPages.includes(r.id.replace(/^m_/, '')))
    .filter(r => !quick || smokePages.includes(r.id.replace(/^m_/, '')))
    .filter((_,index)=>index%shards===shard);
  for (let r = 0; r < routes.length; r++) {
    const id = routes[r].id;
    let count = 0;
    try {
      await open(page, id, true);
      const shape = await inspect(page, id);
      const screenshot = `${id}.jpg`;
      if(!captureIds||captureIds.has(id)){
        await page.screenshot({ path: path.join(out, screenshot), type: 'jpeg', quality: 82, fullPage: true });
        const state=await page.evaluate(()=>JSON.stringify({text:document.body.innerText,values:[...document.querySelectorAll('input,select,textarea')].map(input=>[input.value,input.checked])}));
        screenshots.push({ id, title: shape.heading, file: screenshot, mobile,signature:createHash('sha256').update(state).digest('hex').slice(0,12) });
      }
      if (!screenshotsOnly) {
        const candidates = await edges(page);
        for (const edge of candidates) {
          const sharedKey = `${edge.label}:${edge.target}`;
          if (edge.chrome && shared.has(sharedKey)) continue;
          try {
            // These edges are independent; continuous state belongs to the journey suite.
            await open(page, id, true);
            await edges(page);
            await page.locator(`[data-review-click="${edge.index}"]`).click();
            if (edge.target) {
              await page.waitForFunction(expected => window.WF_RUNTIME_CONTEXT?.routeId === expected, edge.target);
              assert(await page.locator('h1').count(), `Destination ${edge.target} has no heading`);
            } else {
              const close = page.getByRole('button', { name: 'Close panel', exact: true });
              await close.waitFor({ state: 'visible' });
              await close.click();
              await close.waitFor({ state: 'hidden' });
            }
            count++;
            if (edge.chrome) shared.add(sharedKey);
          } catch (e) { failure(`${id} → ${edge.target || edge.overlay} (${edge.label})`, e); }
        }
      }
      results.push({ id, clicked: count, width: shape.width, scrollWidth: shape.scroll });
    } catch (e) { failure(id, e); }
    if ((r + 1) % 20 === 0) console.log(`${mobile ? 'phone' : 'desktop'}: ${r + 1}/${routes.length}; ${errors.length} findings`);
  }
  await context.close();
}

async function journeys(browser, mobile) {
  const prefix = mobile ? 'm_' : '';
  const context = await browser.newContext({ viewport: { width: mobile ? 390 : 1280, height: mobile ? 844 : 900 } });
  const page = await context.newPage();
  const click = async (name, target) => {
    await page.getByText(name, { exact: true }).click();
    await page.waitForFunction(expected => window.WF_RUNTIME_CONTEXT?.routeId === expected, prefix + target);
  };
  try {
    await open(page, prefix + 'invoice_issue', true);
    await click('Issue invoice', 'invoice_issued');
    await click('Ask agent to send invoice', 'agent_send');
    const sendButton = await edges(page);
    const sendEdge = sendButton.find(e => e.target === prefix + 'agent_sent');
    assert(sendEdge, 'Send confirmation missing');
    await page.locator(`[data-review-click="${sendEdge.index}"]`).click();
    await page.waitForFunction(expected => window.WF_RUNTIME_CONTEXT?.routeId === expected, prefix + 'agent_sent');
    await click('Return to invoice', 'invoice_issued');
    assert(await page.getByText('Issued · sent to customer', { exact: true }).isVisible(), 'Sent state was lost');
    await click('Record payment', 'payment_new_015');
    await page.locator('.wf-field').filter({ has: page.getByText('Amount received · GBP', { exact: true }) }).locator('input').fill('600.00');
    await click('Record £600.00 payment', 'invoice_015_paid');
    await click('Back to invoices', 'invoices');
    assert(await page.getByText('Paid · £0.00 outstanding', { exact: true }).filter({visible:true}).isVisible(), 'Paid state was lost');
    await open(page, prefix + 'payment_new', true);
    await click('Link an existing transaction', 'payment_pick');
    const match = page.getByRole('button').filter({ hasText: 'Oak & Co · INV-014' });
    await match.click();
    await page.waitForFunction(expected => window.WF_RUNTIME_CONTEXT?.routeId === expected, prefix + 'payment_link_confirm');
    await click('Link payment', 'invoice_paid');
    await open(page, prefix + 'invoice');
    assert(await page.getByText('£1,200.00 GBP received · remaining £0.00', { exact: true }).isVisible(), 'Payment not retained on invoice');
    await open(page, prefix + 'access_lost', true);
    assert(!(await edges(page)).some(e => /team_switch|overview$/.test(e.target || '')), 'Access-loss recovery opens Studio content');
    results.push({ id: prefix + 'multi_step_journeys', passed: true });
  } catch (e) { failure(prefix + 'multi_step_journeys', e); }
  await context.close();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.WF_BROWSER_CHANNEL || 'chrome', headless: true });
  try {
    const shards=Math.max(1,Math.min(4,Number(process.env.WF_REVIEW_SHARDS)||1));
    await Promise.all([false,true].flatMap(mobile=>Array.from({length:shards},(_,shard)=>survey(browser,mobile,shard,shards))));
    if (!quick && !screenshotsOnly) { await journeys(browser, false); await journeys(browser, true); }
  } finally { await browser.close(); }
  const summary = { sourceRevision: process.env.WF_SOURCE_REVISION, pages: results.filter(r => r.clicked !== undefined).length, clicks: results.reduce((sum, r) => sum + (r.clicked || 0), 0), errors, results, screenshots };
  fs.writeFileSync(path.join(out, 'verification.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ pages: summary.pages, clicks: summary.clicks, errors: summary.errors }, null, 2));
  if (errors.length) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
