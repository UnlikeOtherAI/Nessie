// User journeys for the WF design contract; no live uploads or accounting API.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const wf = createRequire(path.join(process.env.WF_CLI_ROOT, 'package.json'));
const { chromium } = wf('playwright');
const base = process.env.WF_PREVIEW_URL || 'http://127.0.0.1:6417';
const out = process.env.WF_EVIDENCE_DIR;
assert(out, 'WF_EVIDENCE_DIR is required');
fs.mkdirSync(out, { recursive: true });
const results = [];
const errors = [];
const screenshots = new Map();
const captureIds=process.env.WF_CAPTURE_MANIFEST?new Set(JSON.parse(fs.readFileSync(process.env.WF_CAPTURE_MANIFEST,'utf8')).captureIds):null;
const {createHash}=require('node:crypto');
let currentCase='';

async function run(browser, mobile) {
  const prefix = mobile ? 'm_' : '';
  const context = await browser.newContext({ viewport: { width: mobile ? 390 : 1280, height: mobile ? 844 : 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const route = id => prefix + id;
  const url = id => `${base}/${mobile ? 'mobile/' + route(id) + '_mobile' : 'web/' + id}.html`;
  const ready = id => page.waitForFunction(expected => window.WF_RUNTIME_CONTEXT?.routeId === expected, route(id));
  const capture = async id => {
    const signature=await page.evaluate(()=>JSON.stringify({text:document.body.innerText,values:[...document.querySelectorAll('input,select,textarea')].map(input=>[input.value,input.checked])}));
    const hash=createHash('sha256').update(signature).digest('hex').slice(0,12);
    const file = `${route(id)}__${hash}.jpg`;
    if((!captureIds||captureIds.has(route(id)))&&!screenshots.has(route(id)+hash)){
      await page.screenshot({ path: path.join(out, file), type: 'jpeg', quality: 82, fullPage: true });
      screenshots.set(route(id)+hash, { id: route(id), case:currentCase, file, mobile });
    }
    const shape=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth,heading:document.querySelector('h1')?.textContent}));
    assert(shape.heading,'Visible screen heading is missing');
    assert(shape.scroll<=shape.width+2,`Horizontal overflow ${shape.scroll}px at ${shape.width}px`);
  };
  const start = async id => {
    await page.goto(url(id));
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await ready(id);
    await capture(id);
  };
  const click = async (label, target) => {
    const candidates=await page.getByText(label,{exact:true}).all();
    const shown=await Promise.all(candidates.map(candidate=>candidate.isVisible()));
    const actions=candidates.filter((_,index)=>shown[index]);
    assert.equal(actions.length,1,`Expected one visible action: ${label}`);
    await actions[0].click();
    await ready(target);
    await capture(target);
  };
  const visible = async locator => (await Promise.all((await locator.all()).map(item=>item.isVisible()))).some(Boolean);
  const see = async value => assert(await visible(page.getByText(value, { exact: false })), `Missing visible content: ${value}`);
  const absent = async label => assert(!(await visible(page.getByText(label, { exact: true }))), `Forbidden action remains: ${label}`);
  const seeInput = async value => assert(await page.locator('input').evaluateAll((inputs,expected)=>inputs.some(input=>input.value===expected),value),`Missing input value: ${value}`);
  const test = async (id, fn) => {
    currentCase=id;
    try { await fn(); results.push({ id: prefix + id, passed: true }); }
    catch (error) { const finding = { id: prefix + id, message: String(error.message || error) }; errors.push(finding); console.log(JSON.stringify(finding)); }
  };

  await test('upload_partial_recovery', async () => {
    await start('receipts');
    await click('Add receipts', 'upload');
    await click('Upload 2 files', 'upload_progress');
    await click('View upload result', 'upload_partial');
    await see('OfficeLab.pdf was uploaded');
    await click('Choose an unlocked copy', 'locked_replace');
    await see('Locked_invoice.pdf');
    await absent('Upload 2 files');
    await click('Upload unlocked copy', 'locked_processing');
    await see('Locked_invoice');
    await click('Review extracted document', 'locked_review');
    await seeInput('Riverside Repairs');
    await click('Mark ready', 'locked_ready');
    await see('£180.00');
  });
  await test('failed_receipt_identity', async () => {
    await start('problems');
    await page.getByRole('button').filter({ hasText: 'Damaged_scan.pdf' }).click();
    await ready('receipt_failed');
    await click('Retry processing', 'damaged_processing');
    await see('Damaged_scan.pdf');
    await absent('OfficeLab.pdf');
    await click('Enter details manually', 'damaged_manual');
    await seeInput('Paper Depot');
    await click('Save for review', 'damaged_saved');
    await see('Damaged_scan.pdf');
  });
  await test('multiline_invoice_preservation', async () => {
    await start('invoice_multiline_draft');
    await see('Printed handbook');
    await click('Issue invoice', 'invoice_issue');
    await see('Printed handbook');
    await see('£90.00');
    await click('Issue invoice', 'invoice_issued');
    await see('Printed handbook');
    await see('£90.00');
    await click('Preview invoice', 'invoice_issued_preview');
    await see('Printed handbook');
  });
  await test('readonly_attachment_return', async () => {
    await start('permission_readonly');
    await click('View original', 'readonly_source');
    await click('Next page', 'readonly_source_2');
    await click('Return to receipt', 'permission_readonly');
    await absent('Mark ready');
    await absent('Edit receipt');
    await click('Ask agent to explain this receipt', 'readonly_agent');
    await absent('Apply these 2 category changes');
    await see('view-only');
  });
  await test('revoked_team_recovery', async () => {
    await start('access_lost');
    await click('Choose another team', 'permitted_teams');
    await click('Open Retail', 'retail_empty');
    await see('Retail');
    const destinations = await page.locator('a[data-wf-route-target],[data-wf-interactions]').evaluateAll(elements => elements.flatMap(el => {
      const actions = JSON.parse(el.getAttribute('data-wf-interactions') || '[]');
      return [el.getAttribute('data-wf-route-target'), ...actions.map(a => a.targetRoute)].filter(Boolean);
    }));
    for (const target of ['receipts','transactions','accounts','invoices','suppliers','clients']) assert(!destinations.includes(route(target)), `Retail doorway opens Studio: ${target}`);
  });
  await test('invoice_pdf_context', async () => {
    await start('invoice_preview');
    await click('Ask agent for a PDF', 'invoice_pdf_request');
    await see('INV-015');
    await absent('Create this file');
    await click('Create invoice PDF', 'invoice_pdf_ready');
    await see('INV-015.pdf');
    await absent('ready-receipts-november.xlsx');
  });
  await test('software_recovery_identity', async () => {
    await start('schedule_failed');
    await click('Review missed entry', 'software_missed_entry');
    await seeInput('Software supplier');
    await absent('Split amount');
    await click('Save transaction', 'software_missed_saved');
    await see('1 November 2026');
    await see('€29.00');
  });
  await test('import_exclusion_is_not_correction',async()=>{
    await start('import_errors');await click('Exclude this row','import_row_excluded');await see('5 ready');await see('will not be imported');await click('Review 5 ready rows','import_excluded_confirm');await see('Studio Insurance');await click('Import 5 transactions','import_excluded_done');await see('Only the five');
  });
  await test('overpayment_survives_return',async()=>{
    await start('payment_invalid');await click('Allocate the £800.00 receipt','payment_overage');await click('Review allocation','payment_overage_review');await see('800.00');await see('50.00');await click('Allocate £750.00','payment_overage_done');await click('Return to invoice','invoice_paid');await see('£1,250.00');await see('£50.00');await click('Back to invoices','invoices');await page.getByRole('button').filter({hasText:'INV-014'}).click();await ready('invoice');await see('£1,250.00');await see('£50.00');await click('Open payment history','invoice_history');await see('actual incoming bank entry £800.00');
  });
  await test('child_account_first_use',async()=>{
    await start('business_accounts');await see('No child accounts yet');await click('Add child account','child_account_new');await click('Create child account','child_account');await see('£0.00');await click('Record cash purchase','child_transaction_new');await click('Record £8.00 expense','child_transactions');await see('−£8.00');await click('View parent','business_accounts');await see('−£8.00');
  });
  for(const variant of ['single','reordered'])await test(`captured_${variant}_pages`,async()=>{
    await start(variant==='single'?'scan_one_page':'scan_reordered');await click(variant==='single'?'Use this page':'Use this order',`scan_${variant}_processing`);await see(variant==='single'?'1 page':'item detail first');await click('Review captured receipt',`scan_${variant}_review`);await click('Mark ready',`scan_${variant}_review`);await see('Ready');await click('View captured original',`scan_${variant}_source`);await see(variant==='single'?'1 page':'item detail first');await click('Return to captured receipt',`scan_${variant}_review`);await see('Ready');await absent('Mark ready');
  });
  await test('readonly_list_and_chat',async()=>{
    await start('permission_readonly');await click('Back','readonly_receipts');await page.getByRole('button').filter({hasText:'OfficeLab · OL-1082'}).click();await ready('permission_readonly');await absent('Mark ready');if(mobile){await page.getByRole('button',{name:/^(Chat|Help \/ chat)$/}).click();}await page.getByRole('button',{name:'Ask agent',exact:true}).click();await ready('readonly_agent');await see('view-only');await absent('Apply these 2 category changes');
  });
  await test('evidence_unlink_preserves_purchase',async()=>{
    await start('transaction_edit');await click('Manage receipt evidence','transaction_evidence');await click('Unlink receipt only','transaction_evidence_unlinked');await see('£120.00');await click('Return to transaction','transaction_edit');await seeInput('120.00');await see('No receipt linked');
  });
  for(const variant of [{remove:'Remove Design services',first:'invoice_line_removed',prefix:'invoice_remainder',draft:'Review remaining-line draft',total:'60.00',net:'60.00',tax:'0.00',current:'Open remaining-line invoice'},{remove:'Remove Printed handbook',first:'invoice_design_only',prefix:'invoice_design',draft:'Review retained-line draft',total:'540.00',net:'450.00',tax:'90.00',current:'Open Design-services-only invoice'}])await test(`retained_${variant.prefix}_invoice`,async()=>{
    await start('invoice_lines');await click(variant.remove,variant.first);await click(variant.draft,variant.prefix+'_draft');await see('£'+variant.net);await see('£'+variant.tax);await click('Review issue',variant.prefix+'_issue');await click('Issue £'+variant.total+' invoice',variant.prefix+'_issued');await click('View remaining-line PDF',variant.prefix+'_issued_pdf');await see('net £'+variant.net);await see('VAT £'+variant.tax);await click('Return to remaining-line invoice',variant.prefix+'_issued');await click('Review customer email',variant.prefix+'_send');await click('Send reviewed message',variant.prefix+'_sent');await click('Record payment',variant.prefix+'_payment');await click('Review new £'+variant.total+' payment',variant.prefix+'_payment_review');await click('Create and allocate £'+variant.total,variant.prefix+'_paid');await click('Return to invoices','invoices');await page.getByRole('button').filter({hasText:'INV-015'}).click();await ready(variant.prefix+'_paid');await capture(variant.prefix+'_paid');await see('£'+variant.net);await see('VAT £'+variant.tax);
  });
  for(const origin of ['receipt_ready_linked','receipt_bulk'])for(const actor of ['CFO','Personal assistant'])await test(`${origin}_${actor.replaceAll(' ','_')}_continuity`,async()=>{
    await start(origin);if(mobile)await page.getByRole('button',{name:/^(Chat|Help \/ chat)$/}).click();await page.getByRole('button',{name:'Ask agent',exact:true}).click();await ready('agent_request');const contextText=origin==='receipt_bulk'?'3 selected receipts':'OL-1082';await see(contextText);if(actor==='Personal assistant'){await click('Change agent','agent_picker');await click('Personal assistant','agent_personal');await see(contextText);}await click('Send message','agent_received');await see(actor);await see(contextText);await click('Back',actor==='CFO'?'agent_request':'agent_personal');await see(contextText);await click('Send message','agent_received');await click('Continue conversation',actor==='CFO'?'agent_request':'agent_personal');await see(contextText);
  });
  await test('evidence_back_never_reattaches',async()=>{
    await start('transaction_evidence');await click('Unlink receipt only','transaction_evidence_unlinked');await click('Back','transaction_evidence');await see('No receipt linked');await absent('Unlink receipt only');await click('Choose existing receipt','transaction_evidence_pick');await click('Cancel','transaction_edit');await see('No receipt linked');
  });
  for(const variant of [{prefix:'invoice_remainder',remove:'Remove Design services',first:'invoice_line_removed',draft:'Review remaining-line draft',total:'60.00'},{prefix:'invoice_design',remove:'Remove Printed handbook',first:'invoice_design_only',draft:'Review retained-line draft',total:'540.00'}])await test(`${variant.prefix}_back_preserves_lifecycle`,async()=>{
    await start('invoice_lines');await click(variant.remove,variant.first);await click(variant.draft,variant.prefix+'_draft');await click('View remaining-line PDF',variant.prefix+'_draft_pdf');await see('not issued');await click('Return to remaining-line invoice',variant.prefix+'_draft');await click('Review issue',variant.prefix+'_issue');await click('Issue £'+variant.total+' invoice',variant.prefix+'_issued');await click('Back','invoices');await page.getByRole('button').filter({hasText:'INV-015'}).click();await ready(variant.prefix+'_issued');await click('Review customer email',variant.prefix+'_send');await click('Back',variant.prefix+'_issued');await click('Review customer email',variant.prefix+'_send');await click('Send reviewed message',variant.prefix+'_sent');await click('Back',variant.prefix+'_issued');await see('Sent to accounts@oak.example');
  });
  await context.close();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.WF_BROWSER_CHANNEL || 'chrome', headless: true });
  try { await run(browser, false); await run(browser, true); } finally { await browser.close(); }
  const report = { sourceRevision: process.env.WF_SOURCE_REVISION, results, errors, screenshots: [...screenshots.values()] };
  fs.writeFileSync(path.join(out, 'journeys.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ passed: results.length, errors }, null, 2));
  if (errors.length) process.exitCode = 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
