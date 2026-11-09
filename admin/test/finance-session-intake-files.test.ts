import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand } from '../src/components/features/finance/finance-transition'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { beginFileSelection, finishFileSelection, inspectReceiptFile } from '../src/components/features/finance/receipt-files'
import { editIntakeField, intakeFieldValues } from '../src/components/features/finance/intake-rules'
import { editReceiptField } from '../src/components/features/finance/receipt-editor'
import { getReceipt, receiptSourceAvailable } from '../src/components/features/finance/receipt-model'
import { receiptOriginal } from '../src/components/features/finance/receipt-source'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, fields: {}, savedFields: {}, records: initialFinanceRecords(),
  epoch: 0, menuScreen: 'overview' })
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const run = (session: FinanceSession, screen: string, nodeId: string, targetRoute?: string) => {
  const projected = projectFinanceRecords(screens[screen]!, screen, session, screens)
  return applyFinanceCommand(session, { screen, nodeId, actions: nodes(projected.content)
    .find(node => node.id === nodeId)?.interaction ?? (targetRoute ? [{ type: 'navigation', targetRoute }] : []) })
}
const pdf = (name = 'Actual picked original.pdf', text = 'retained exact bytes') =>
  new File([`%PDF-1.4\n${text}\n%%EOF`], name, { type: 'application/pdf', lastModified: 123 })
const choose = async (session: FinanceSession, screen: string, files: File[]): Promise<FinanceSession> => {
  const first = session.records.receipts.intake.nextSource
  session = beginFileSelection(session, screen, files.length)
  return finishFileSelection(session, screen, await Promise.all(files.map((file, index) =>
    inspectReceiptFile(file, `file-${first + index}`))), first)
}

test('validation Back retains the upload selection while explicit Cancel clears its owning File draft', async () => {
  const file = pdf()
  let session = await choose(initial(), 'upload', [file, new File(['MZ'], 'bad.exe')])
  session.fields['transaction_new:input_618'] = 'Unrelated draft'
  session = run(session, 'upload', 'receipt-files-save').session
  const back = run(session, 'upload_invalid', 'receipt-files-correct')
  assert.equal(back.destination, 'upload')
  assert.equal(Object.values(back.session.records.receipts.intake.fileDrafts)[0]!.choices[0]!.source.blob, file)
  const canceled = run(session, 'upload_invalid', 'receipt-files-cancel')
  assert.equal(canceled.destination, 'receipts')
  assert.deepEqual(canceled.session.records.receipts.intake.fileDrafts, {})
  assert.equal(canceled.session.records.receipts.intake.batches.length, 0)
  assert.equal(canceled.session.fields['transaction_new:input_618'], 'Unrelated draft')
})

test('C05-003: selected files own retained bytes, metadata and result; repeated Save cannot duplicate the batch', async () => {
  const file = pdf()
  let session = await choose(initial(), 'upload', [file])
  const kept = run(session, 'upload', 'receipt-files-save')
  assert.equal(kept.destination, 'upload_progress')
  session = kept.session
  const batch = session.records.receipts.intake.batches[0]!, receipt = getReceipt(session, batch.receiptIds[0]!)!
  assert.equal(receipt.sources[0]!.blob, file)
  assert.equal(receipt.sources[0]!.size, file.size)
  assert.equal(receipt.sources[0]!.lastModified, 123)
  assert.equal(receipt.values.supplier, '')
  assert.equal(receipt.values.total, '')
  assert.match(JSON.stringify(projectFinanceRecords(screens.upload_progress!, 'upload_progress', session)), /Actual picked/)
  assert.doesNotMatch(JSON.stringify(projectFinanceRecords(screens.upload_progress!, 'upload_progress', session)), /Locked_invoice/)
  session = run(session, 'upload', 'receipt-files-save').session
  assert.equal(session.records.receipts.intake.batches.length, 1)
  assert.deepEqual(session.records.movements, initial().records.movements)
  const original = receiptOriginal({ ...session, records: { ...session.records,
    receipts: { ...session.records.receipts, selectedId: receipt.id } } }, 'receipt_source', screens)
  assert.equal(await original.blob!.text(), await file.text())
  assert.equal(original.filename, file.name)
})

test('C05-003/004: reject unsupported headers, names, empty and oversized files; retain the valid subset once', async () => {
  assert.equal((await inspectReceiptFile(new File(['MZ'], 'notes.exe'), 'a')).error, 'unsupported')
  assert.equal((await inspectReceiptFile(new File(['wrong'], 'fake.pdf'), 'b')).error, 'unsupported')
  assert.equal((await inspectReceiptFile(new File([], 'empty.png'), 'c')).error, 'empty')
  assert.equal((await inspectReceiptFile(new File([new Uint8Array(25 * 1024 * 1024 + 1)], 'large.pdf'), 'd'))
    .error, 'oversized')
  let session = await choose(initial(), 'upload', [pdf(), new File(['MZ'], 'notes.exe')])
  const invalid = run(session, 'upload', 'receipt-files-save')
  assert.equal(invalid.destination, 'upload_invalid')
  assert.equal(invalid.session.records.receipts.intake.batches.length, 0)
  session = run(invalid.session, 'upload_invalid', 'receipt-files-keep-subset').session
  assert.equal(session.records.receipts.intake.batches[0]!.receiptIds.length, 1)
  assert.deepEqual(session.records.receipts.intake.batches[0]!.rejected, [{ filename: 'notes.exe', error: 'unsupported' }])
  const ids = Object.keys(session.records.receipts.byId)
  session = run(session, 'upload_progress', 'receipt-batch-pause').session
  session = run(session, 'upload_interrupted', 'receipt-batch-resume').session
  assert.deepEqual(Object.keys(session.records.receipts.byId), ids)
})

test('C06-002: replacement rejects empty/multiple choices, Cancel drops bytes, commit invalidates review of only its owner',
  async () => {
    let session = initial()
    session.records.receipts.byId.damaged!.status = 'Ready'
    session = run(session, 'receipt_failed', 'open-replacement', 'damaged_replace').session
    assert.equal(run(session, 'damaged_replace', 'receipt-files-save').session.records.receipts.intake
      .fileErrors.damaged_replace, 'chooseFile')
    session = await choose(session, 'damaged_replace', [pdf('clear.pdf'), pdf('extra.pdf')])
    assert.equal(run(session, 'damaged_replace', 'receipt-files-save').session.records.receipts.intake
      .fileErrors.damaged_replace, 'oneFile')
    session = await choose(session, 'damaged_replace', [pdf('cancel.pdf')])
    session = run(session, 'damaged_replace', 'receipt-files-cancel').session
    assert.equal(Object.keys(session.records.receipts.intake.fileDrafts).length, 0)
    assert.equal(getReceipt(session, 'damaged')!.sources.length, 1)
    session = run(session, 'receipt_failed', 'open-replacement', 'damaged_replace').session
    session = await choose(session, 'damaged_replace', [pdf('actual-replacement.pdf')])
    session = run(session, 'damaged_replace', 'receipt-files-save').session
    assert.equal(getReceipt(session, 'damaged')!.sources.length, 2)
    assert.equal(getReceipt(session, 'damaged')!.status, 'Processing')
    assert.equal(getReceipt(session, 'office')!.sources.length, 1)
    assert.equal(getReceipt(session, 'damaged')!.sources[1]!.filename, 'actual-replacement.pdf')
    assert.equal(run(session, 'receipt_processing', 'receipt-processing-check').destination, 'damaged_manual')
  })

test('C07-003: explicit manually created sourceTask wins over ambient selection', async () => {
  let session = initial()
  session = editReceiptField(session, 'receipt_manual', 'input_307', 'Manual owner')!
  session = run(session, 'receipt_manual', 'button_320').session
  session.records.receipts.sourceTask = { receiptId: 'manual-1', mode: 'attach', returnRoute: 'receipt_review' }
  session.records.receipts.selectedId = 'office'
  session = await choose(session, 'upload', [pdf('manual-original.pdf')])
  session = run(session, 'upload', 'receipt-files-save').session
  assert.equal(getReceipt(session, 'manual-1')!.sources[0]!.filename, 'manual-original.pdf')
  assert.equal(getReceipt(session, 'office')!.sources.length, 1)
  const review = projectFinanceRecords(screens.receipt_review!, 'receipt_review', session, screens)
  assert.ok(!nodes(review.content).some(node => node.id === 'image_282'))
})

test('C07-002/003: new transaction attaches to its evidence draft without changing saved movement evidence', async () => {
  let session = run(initial(), 'new_transaction_evidence', 'button_3392', 'new_transaction_evidence_attach').session
  session = await choose(session, 'new_transaction_evidence_attach', [pdf('draft.pdf')])
  session = run(session, 'new_transaction_evidence_attach', 'receipt-files-save').session
  const id = session.records.receipts.movementTask!.evidenceReceiptId!
  assert.equal(getReceipt(session, id)!.sources[0]!.filename, 'draft.pdf')
  assert.equal(getReceipt(session, id)!.movementId, undefined)
  assert.equal(getReceipt(session, 'office')!.movementId, 'office')
  assert.equal(getReceipt(session, 'office')!.sources.length, 1)
  const hub = JSON.stringify(projectFinanceRecords(screens.new_transaction_evidence!,
    'new_transaction_evidence', session, screens))
  assert.doesNotMatch(hub, /Reviewed · original retained/)
  assert.match(hub, /draft.pdf/)
})

test('C07-004/C01-009: every authored page has explicit bytes or useful missing-source recovery; cold downloads expose actions',
  async () => {
    const session = initial(), one = receiptOriginal(session, 'receipt_source', screens)
    const two = receiptOriginal(session, 'receipt_source_2', screens)
    assert.equal(one.blob!.type, 'image/svg+xml')
    assert.equal(two.blob, undefined)
    for (const screen of ['receipt_source_2_download', 'readonly_source_2_download']) {
      const projected = projectFinanceRecords(screens[screen]!, screen, session, screens)
      assert.ok(nodes(projected.content).some(node => node.id === 'receipt-original-missing'))
      assert.ok(nodes(projected.content).some(node => node.id === 'receipt-original-previous'))
      assert.ok(!nodes(projected.content).some(node => node.id === 'receipt-original-download'))
    }
    assert.equal(receiptOriginal(session, 'credit_note_source', screens).blob, undefined)
    const missing = projectFinanceRecords(screens.credit_note_source!, 'credit_note_source', session, screens)
    assert.ok(nodes(missing.content).some(node => node.id === 'receipt-original-missing'))
    assert.ok(!nodes(missing.content).some(node => node.id === 'receipt-original-download'))
  })

test('C07-004/005: deletion retires all owned original bytes and rejects stale source views; other receipts survive', async () => {
  let session = initial()
  session.records.receipts.sourceTask = { receiptId: 'office', mode: 'attach', returnRoute: 'receipt_review' }
  session = await choose(session, 'upload', [pdf()])
  session = run(session, 'upload', 'receipt-files-save').session
  session = run(session, 'receipt_delete', 'button_393').session
  assert.ok(getReceipt(session, 'office')!.sources.every(source => !source.available && !source.blob))
  assert.equal(receiptSourceAvailable(session, 'office'), false)
  assert.equal(receiptOriginal(session, 'receipt_source', screens).blob, undefined)
  assert.equal(run(session, 'receipts', 'receipt-original-open:office:file-1').destination, 'receipt_deleted')
  assert.ok(receiptOriginal({ ...session, records: { ...session.records, receipts: {
    ...session.records.receipts, selectedId: 'harbour' } } }, 'harbour_source', screens).blob)
})

test('C05-001/005: rules commit all inputs, distinguish Add, validate disconnected mailboxes and discard edits; address is one value',
  () => {
    let session = run(initial(), 'intake', 'button_1543').session
    for (const [id, value] of Object.entries({ select_1550: 'Connect a mailbox in Apps', input_1551: 'orders@new.example',
      input_1552: 'November invoice', checkbox_1553: 'false' })) session = editIntakeField(session, 'intake_rule', id, value)!
    const refused = run(session, 'intake_rule', 'button_1555')
    assert.equal(refused.destination, 'intake_rule')
    session = editIntakeField(refused.session, 'intake_rule', 'select_1550', 'Studio billing mailbox')!
    session = run(session, 'intake_rule', 'button_1555').session
    assert.equal(session.records.receipts.intake.rules.length, 2)
    assert.deepEqual(session.records.receipts.intake.rules[1], { id: 'rule-1', mailbox: 'Studio billing mailbox',
      sender: 'orders@new.example', subject: 'November invoice', attachmentsOnly: false })
    session = run(session, 'intake', 'intake-rule-open:rule-1').session
    session = editIntakeField(session, 'intake_rule', 'input_1551', 'unsaved@new.example')!
    session = run(session, 'intake_rule', 'intake-rule-cancel').session
    assert.equal(session.records.receipts.intake.rules[1]!.sender, 'orders@new.example')
    session = editIntakeField(session, 'intake', 'input_1532', 'unrelated@new.example')!
    assert.equal(intakeFieldValues(session, 'intake').input_1532, intakeFieldValues(session, 'intake_copied').input_1548)
  })

test('late validation cannot restore canceled or superseded selections', async () => {
  let session = beginFileSelection(initial(), 'upload'), token = session.records.receipts.intake.nextSource - 1
  const choice = await inspectReceiptFile(pdf(), 'file-1')
  session = run(session, 'upload', 'receipt-files-cancel').session
  assert.equal(finishFileSelection(session, 'upload', [choice], token), session)
  session = beginFileSelection(session, 'upload')
  assert.equal(finishFileSelection(session, 'upload', [choice], token), session)
  assert.ok(session.records.receipts.intake.fileDrafts['upload:batch']!.checking)
})

test('manual Attach original saves the pending owner through the shared leave dialog before keeping its file', async () => {
  let session = editReceiptField(initial(), 'receipt_manual', 'input_307', 'Pending manual owner')!
  let result = run(session, 'receipt_manual', 'button_321')
  assert.equal(result.destination, 'receipt_manual')
  assert.equal(result.session.records.receipts.sourceTask!.receiptId, 'manual-1')
  result = run(result.session, 'receipt_manual', 'receipt-leave-save')
  assert.equal(result.destination, 'upload')
  session = await choose(result.session, 'upload', [pdf('pending-manual.pdf')])
  session = run(session, 'upload', 'receipt-files-save').session
  assert.equal(getReceipt(session, 'manual-1')!.values.supplier, 'Pending manual owner')
  assert.equal(getReceipt(session, 'manual-1')!.sources[0]!.filename, 'pending-manual.pdf')
  assert.equal(getReceipt(session, 'office')!.sources.length, 1)
})

test('capture and email page doors retain their owner and use declared source routes', () => {
  let session = initial()
  session = run(session, 'scan_reordered', 'button_3033').session
  let result = run(session, 'scan_reordered_source', 'receipt-original-next')
  assert.equal(result.destination, 'receipt_source_2')
  assert.equal(result.session.records.receipts.selectedId, 'office')
  assert.ok(receiptOriginal(result.session, 'receipt_source_2', screens).blob)
  result = run(initial(), 'office_email_source', 'receipt-original-next')
  assert.equal(result.destination, 'receipt_source_2')
  assert.equal(result.session.records.receipts.selectedId, 'office-email')
  assert.equal(receiptOriginal(result.session, 'receipt_source_2', screens).blob, undefined)
  assert.ok(receiptOriginal(run(result.session, 'receipt_source_2', 'receipt-original-previous').session,
    'receipt_source', screens).blob)
})
