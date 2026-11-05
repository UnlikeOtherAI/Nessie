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
  const rowClick=async(label,target)=>{await page.getByRole('button').filter({hasText:label}).filter({visible:true}).click();await ready(target);await capture(target);};
  const financeNav=async(label,target)=>{if(mobile)await click('Finance menu','finance_menu');await click(label,target);};
  const test = async (id, fn) => {
    currentCase=id;
    try { await fn(); results.push({ id: prefix + id, passed: true }); }
    catch (error) { const finding = { id: prefix + id, message: String(error.message || error) }; errors.push(finding); console.log(JSON.stringify(finding)); }
  };

  await test('upload_partial_recovery', async () => {
    await start('receipts');
    assert.equal(await page.getByRole('button').filter({hasText:/OfficeLab · (Email|email) copy/}).filter({visible:true}).count(),1,'One email-copy state should be visible');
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
  for(const mode of ['existing','new'])await test(`supplier_${mode}_payment_reopens_paid`,async()=>{
    await start('supplier_bill');await click('Record or link payment','supplier_pay');
    if(mode==='existing'){await rowClick('Studio Power · SP224B','supplier_pay_confirm');await click('Confirm payment allocation','supplier_bill_paid');}
    else{await click('Record a payment without a bank entry','supplier_pay_new');await click('Review payment','supplier_pay_new_confirm');await click('Create and allocate £140.00','supplier_bill_paid');}
    await click('Back','supplier_bill');await see('£240.00 paid · £0.00 due');await absent('Record or link payment');await click('Back','receipts');await click('Next','receipts_page_2');await rowClick('Studio Power · SP-224','supplier_bill');await see('£0.00 due');await financeNav('Suppliers','suppliers');await rowClick('Studio Power','supplier_power');await click('View supplier invoice','supplier_bill');await see('£0.00 due');await absent('Record or link payment');
  });
  for(const overage of [false,true])await test(`full_credit_refund_${overage?'overage':'standard'}_is_final`,async()=>{
    if(overage){await start('payment_overage_review');await click('Allocate £750.00','payment_overage_done');await click('Return to invoice','invoice_paid');}
    else{await start('payment_link_confirm');await click('Link payment','invoice_paid');}
    await click('Credit or refund paid invoice','paid_invoice_credit');await click('Record full £1,200.00 credit','paid_invoice_credited');await click('Record or link £1,200.00 refund','paid_refund_pick');await click('Record a new refund','paid_refund_new');await click('Create and link refund','paid_refund_done');await click('Back','invoice');await see('Refund recorded and linked once');await absent('Record full £1,200.00 credit');await absent('Record or link £1,200.00 refund');if(overage)await see('unallocated £50.00');await click('Back to invoices','invoices');await rowClick('INV-014','invoice');await see('Credited');await see('Refund recorded and linked once');await click('View invoice history','invoice_history');await see('Refund recorded once');
  });
  await test('partial_invoice_credit_refund_is_final',async()=>{
    await start('invoice_credit_review');await click('Confirm credit note','invoice_credited');await click('Record or link £450.00 refund','customer_refund');await click('Link an existing £450.00 refund','customer_refund_existing');await click('Link existing refund','customer_refund_done');await click('Back','invoice');await see('Original payment: £450.00');await see('Refund recorded and linked once');await absent('Record or link £450.00 refund');await click('Back to invoices','invoices');await rowClick('INV-014','invoice');await see('Refund recorded and linked once');
  });
  await test('archive_restore_account_lifecycle',async()=>{
    await start('account');await click('Edit account','account_edit');await click('Archive account','account_archive');await click('Choose replacement for Studio rent','account_archive_replace');await click('Review archive','account_archive_confirm');await click('Archive account','account_archived_done');await click('Back to accounts','accounts');await absent('Main account');await click('Archived accounts','accounts_archived');await rowClick('Main account','account_archived_done');await see('£12,345.67');await financeNav('Scheduled entries','schedules');await rowClick('Studio rent','schedule');await see('Reserve bank');await financeNav('Accounts','accounts');await click('Archived accounts','accounts_archived');await rowClick('Main account','account_archived_done');await click('Restore Main account','main_account_restore');await click('Restore Main account','account');await see('Reconcile account');await click('Back','accounts');await click('Archived accounts','accounts_archived');await rowClick('Old cash box','account_restore');await click('Restore account','accounts');await rowClick('Old cash box','old_cash_account');await see('Restored');await click('Back to accounts','accounts');await click('Archived accounts','accounts_archived');await absent('Old cash box');
  });
  await test('receipt_ready_category_link_survives_lists',async()=>{
    await start('receipt_review');await click('Mark ready','receipt_ready_unlinked');await click('History','receipt_history');await click('Back','receipt_ready_unlinked');await click('Back to all receipts','receipts');await rowClick('OfficeLab · OL-1082','receipt_ready_unlinked');await see('Office supplies');await click('Find matching transaction','receipt_match');await rowClick('OfficeLab · Main account','receipt_match_confirm');await click('Link receipt','transaction');await financeNav('Receipts','receipts');await click('Ready','ready_queue');await rowClick('OfficeLab · OL-1082','receipt_ready_linked');await see('Linked transaction');await click('History','receipt_history');await click('Back','receipt_ready_linked');await click('Back to all receipts','receipts');await page.locator('.wf-tab').filter({hasText:'Needs review'}).click();await ready('review_queue');await capture('review_queue');await absent('OfficeLab · OL-1082');
  });
  await test('eurotrain_ready_survives_lists',async()=>{
    await start('receipt_fx');await click('Mark ready in EUR','receipt_fx_ready');await click('Back to receipts','receipts');await rowClick('Eurotrain · ET-432','receipt_fx_ready');await see('€49.00');await financeNav('Receipts','receipts');await page.locator('.wf-tab').filter({hasText:'Needs review'}).click();await ready('review_queue');await capture('review_queue');await absent('Eurotrain · ET-432');
  });
  await test('applied_category_survives_review_queue',async()=>{
    await start('agent_review_queue');await click('Apply reviewed category suggestions','review_queue');await see('Office supplies · compare source');await absent('2 Nov 2026 · category missing · compare source');await rowClick('OfficeLab · OL-1082','receipt_review');await see('Needs review');
  });
  await test('keep_duplicate_separate_survives_lists',async()=>{
    await start('duplicate_compare');await click('Keep both as separate purchases','duplicate_separate');await click('Keep separate','duplicate_history');await see('kept both as separate purchases');await absent('OfficeLab · first upload kept');await click('Back to duplicate receipts','duplicates');await absent('OfficeLab · 2 documents');await financeNav('Receipts','receipts');await rowClick('OfficeLab · email copy','office_email_review');await see('kept this as a separate purchase');await click('Mark ready','office_email_ready');await click('Back to receipts','receipts');await rowClick('OfficeLab · email copy','office_email_ready');await see('Reviewed separate purchase');
  });
  await test('recovered_damaged_receipt_reopens_ready',async()=>{
    await start('receipt_failed');await click('Enter details manually','damaged_manual');await click('Save for review','damaged_saved');await click('Continue reviewing','damaged_review');await click('Mark ready','damaged_ready');await click('Back to receipts','receipts_page_2');await rowClick('Damaged_scan.pdf','damaged_ready');await see('Ready');await see('£75.00');await financeNav('Receipts','receipts');await click('Problems','problems');await absent('Retry available');
  });
  await test('unlocked_receipt_reopens_ready',async()=>{
    await start('locked_replace');await click('Upload unlocked copy','locked_processing');await click('Review extracted document','locked_review');await click('Mark ready','locked_ready');await financeNav('Receipts','receipts');await rowClick('Locked_invoice · RR-023','locked_ready');await see('£180.00');await see('Ready');
  });
  await test('linked_receipt_rereview_preserves_evidence',async()=>{
    await start('receipt_ready_linked');await click('Edit receipt','linked_receipt_edit');await click('Save for review','receipt_saved');await click('Continue reviewing','receipt_review');await click('Mark ready','receipt_ready_linked');await see('Linked transaction');await click('Back to all receipts','receipts');await rowClick('OfficeLab · OL-1082','receipt_ready_linked');await see('Linked transaction');
  });
  await test('review_proposal_excludes_completed_documents',async()=>{
    await start('receipt_review');await click('Mark ready','receipt_ready_unlinked');await click('Back to all receipts','receipts');await rowClick('Eurotrain · ET-432','receipt_fx');await click('Mark ready in EUR','receipt_fx_ready');await financeNav('Receipts','receipts');await click('Duplicates','duplicates');await rowClick('OfficeLab · 2 documents','duplicate_compare');await click('Continue','duplicate_confirm');await click('Confirm duplicate','receipt_duplicate');await financeNav('Receipts','receipts');await page.locator('.wf-tab').filter({hasText:'Needs review'}).click();await ready('review_queue');await capture('review_queue');await absent('OfficeLab · Email copy');await click('Ask agent to review current queue','agent_review_queue');await absent('OL-1082 · propose Office supplies; compare totals with retained original.');await absent('ET-432 · propose Travel; keep EUR and resolve the reporting rate separately.');await absent('OfficeLab email copy · resolve likely duplicate before applying a category.');await see('SI-028');
  });
  await test('replacement_schedule_edit_keeps_reserve',async()=>{
    await start('account_archive_confirm');await click('Archive account','account_archived_done');await financeNav('Scheduled entries','schedules');await rowClick('Studio rent','schedule');await click('Edit schedule','schedule_new');const account=page.locator('.wf-field').filter({has:page.getByText('Account',{exact:true})}).filter({visible:true}).locator('select');assert.equal(await account.locator('option:checked').textContent(),'Reserve bank · GBP');assert(!(await account.locator('option').allTextContents()).some(value=>value.includes('Main account')));await click('Save schedule','schedule');await see('Reserve bank');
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
