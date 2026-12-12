import assert from 'node:assert/strict'
import test from 'node:test'
import { crc32 } from 'node:zlib'
import { createReceiptCategoryFixture, png, receiptPdf } from './finance-cash-receipt-category.fixture.js'
import { financeNamespaceDbAvailable } from './finance-clients-fixture.js'

const skip = !financeNamespaceDbAvailable
const taxi = { readable: true, categoryIndex: 1, reason: 'A taxi fare.', supplier: 'City Cabs',
  date: '2024-01-14', total: '12.5', currency: 'gbp' }

test('a suggestion is read once per input and applies only what a person accepts', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    const account = await f.save({ action: 'account', name: 'Wallet', date: '2024-01-01',
      opening: { currency: 'GBP', amount: '100.00' } })
    const travel = await f.label({ action: 'create', group: 'category', kind: 'expense', name: 'Travel' })
    const office = await f.label({ action: 'create', group: 'category', kind: 'expense', name: 'Office supplies' })
    const sales = await f.label({ action: 'create', group: 'category', kind: 'income', name: 'Sales' })
    const receiptId = await f.upload('Taxi to the client')

    const before = await f.category(receiptId)
    assert.equal(before.suggestion, null)
    assert.equal(before.blocked, null)
    assert.deepEqual(before.categories.map(item => item.name), ['Office supplies', 'Travel'],
      'income categories are not offered for an expense receipt')
    assert.equal(f.stub.requests.length, 0, 'reading the category never calls a model')
    await f.requestSuggestion(receiptId, false, false)
    assert.equal((await f.category(receiptId)).suggestion, null)
    assert.equal(f.stub.requests.length, 0, 'image processing needs an explicit person request')

    f.stub.reads(taxi)
    const suggested = await f.suggest(receiptId)
    assert.deepEqual(suggested.suggestion?.category, { id: travel, name: 'Travel' })
    assert.equal(suggested.suggestion?.state, 'suggested')
    assert.equal(suggested.suggestion?.current, true)
    assert.deepEqual(suggested.suggestion?.read, { supplier: 'City Cabs', date: '2024-01-14',
      money: { currency: 'GBP', amount: '12.50' } })
    assert.equal(suggested.applied, null, 'a suggestion applies nothing')
    assert.equal(suggested.revision, 1)
    const sent = f.stub.requests[0]!
    assert.ok(sent.includes('data:image/png;base64,' + (await f.stored(receiptId)).toString('base64')),
      'the stored original is sent')
    assert.ok(![travel, office, sales, receiptId].some(id => sent.includes(id)), 'no record id reaches the model')
    assert.ok(!sent.includes('Sales'))
    assert.ok(!sent.includes('2024-01-15') && !sent.includes('12.50'), 'entered facts cannot be echoed back as read')
    await f.suggest(receiptId)
    await f.suggest(receiptId, true)
    assert.equal(f.stub.requests.length, 1, 'a settled answer is not asked for twice')

    assert.equal((await f.send({ action: 'categoriseReceipt', receiptId, expectedRevision: 1,
      entryId: null, categoryId: sales })).statusCode, 409)
    await f.save({ action: 'categoriseReceipt', receiptId, expectedRevision: 1, categoryId: travel, entryId: null })
    assert.equal((await f.send({ action: 'categoriseReceipt', receiptId, expectedRevision: 1,
      entryId: null, categoryId: office })).statusCode, 409, 'a stale decision is refused')
    const accepted = await f.category(receiptId)
    assert.deepEqual(accepted.applied, { id: travel, name: 'Travel', archived: false })
    assert.equal(accepted.entryId, null)
    const [decision] = (await f.detail(receiptId)).history
    assert.ok(decision?.kind === 'categorised')
    assert.deepEqual([decision.category, decision.suggested], [{ id: travel, name: 'Travel' }, true])

    await f.save({ action: 'postReceipt', receiptId, expectedRevision: 2, accountId: account, date: '2024-01-15' })
    const entryId = (await f.detail(receiptId)).movement!.id
    const carried = await f.classification(entryId)
    assert.deepEqual(carried.current?.splits.map(split => [split.categoryId, split.amount]), [[travel, '-12.50']])
    const revision = await f.db.financeCashClassificationRevision.findFirstOrThrow({ where: { entryId } })
    assert.equal(revision.actorId, f.actors.writer.actor.actorId, 'a carried category names who recorded it')

    const tag = await f.label({ action: 'create', group: 'tag', name: 'Client visit' })
    assert.equal((await f.post('/api/v1/finance/cash/transactions/' + entryId + '/classification', {
      key: crypto.randomUUID(), command: { expectedRevision: 1, tagIds: [tag],
        splits: [{ categoryId: travel, amount: '-12.50' }] },
    })).statusCode, 200)
    assert.equal((await f.send({ action: 'categoriseReceipt', receiptId, expectedRevision: 3, categoryId: office,
      entryId: null })).statusCode, 409, 'a decision admitted without the expense cannot classify it')
    await f.save({ action: 'categoriseReceipt', receiptId, expectedRevision: 3, categoryId: office, entryId })
    const corrected = await f.classification(entryId)
    assert.deepEqual(corrected.current?.splits.map(split => split.categoryId), [office])
    assert.deepEqual(corrected.current?.tags.map(item => item.id), [tag], 'a correction keeps the tags')
    const [correction] = (await f.detail(receiptId)).history
    assert.ok(correction?.kind === 'categorised' && !correction.suggested)
    assert.equal((await f.category(receiptId)).entryId, entryId)

    await f.save({ action: 'categoriseReceipt', receiptId, expectedRevision: 4, categoryId: null, entryId })
    assert.deepEqual((await f.classification(entryId)).current?.splits, [])
    assert.equal(f.stub.requests.length, 1)

    assert.equal((await f.post('/api/v1/finance/cash/transactions/' + entryId + '/classification', {
      key: crypto.randomUUID(), command: { expectedRevision: 4, tagIds: [], splits: [
        { categoryId: travel, amount: '-2.50' }, { categoryId: office, amount: '-10.00' }] },
    })).statusCode, 200)
    const split = await f.category(receiptId)
    assert.deepEqual([split.split, split.editable, split.applied], [true, false, null])
    assert.equal((await f.send({ action: 'categoriseReceipt', receiptId, expectedRevision: 5,
      entryId, categoryId: travel })).statusCode, 409, 'a split is edited on the transaction')
  } finally { await f.close() }
})

test('a chosen category is carried only while active and never over an existing one', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    const account = await f.save({ action: 'account', name: 'Wallet', date: '2024-01-01',
      opening: { currency: 'GBP', amount: '100.00' } })
    const travel = await f.label({ action: 'create', group: 'category', kind: 'expense', name: 'Travel' })
    const meals = await f.label({ action: 'create', group: 'category', kind: 'expense', name: 'Meals' })
    const entry = (amount: string, description: string) => f.save({ action: 'entry', accountId: account,
      date: '2024-01-15', amount, description, receiptId: null, supplierId: null })

    const first = await f.upload('Lunch', await receiptPdf('Lunch'), 'application/pdf', '8.00')
    await f.save({ action: 'categoriseReceipt', receiptId: first, expectedRevision: 1, categoryId: meals,
      entryId: null })
    const unclassified = await entry('-8.00', 'Card payment')
    await f.save({ action: 'matchReceipt', receiptId: first, expectedRevision: 2, entryId: unclassified })
    assert.deepEqual((await f.classification(unclassified)).current?.splits.map(split => split.categoryId), [meals])

    const second = await f.upload('Train', await receiptPdf('Train'), 'application/pdf', '9.00')
    await f.save({ action: 'categoriseReceipt', receiptId: second, expectedRevision: 1, categoryId: meals,
      entryId: null })
    const classified = await entry('-9.00', 'Ticket')
    assert.equal((await f.post('/api/v1/finance/cash/transactions/' + classified + '/classification', {
      key: crypto.randomUUID(), command: { expectedRevision: 0, tagIds: [],
        splits: [{ categoryId: travel, amount: '-9.00' }] },
    })).statusCode, 200)
    await f.save({ action: 'matchReceipt', receiptId: second, expectedRevision: 2, entryId: classified })
    assert.deepEqual((await f.classification(classified)).current?.splits.map(split => split.categoryId), [travel])
    assert.deepEqual((await f.category(second)).applied?.id, travel)

    const third = await f.upload('Taxi', png, 'image/png', '7.00')
    await f.save({ action: 'categoriseReceipt', receiptId: third, expectedRevision: 1, categoryId: travel,
      entryId: null })
    await f.label({ action: 'archive', id: travel, expectedRevision: 1 })
    assert.equal((await f.category(third)).applied?.archived, true)
    await f.save({ action: 'postReceipt', receiptId: third, expectedRevision: 2, accountId: account, date: '2024-01-15' })
    assert.equal((await f.classification((await f.detail(third)).movement!.id)).current, null)
    assert.equal(f.stub.requests.length, 0)
  } finally { await f.close() }
})

test('missing providers, unreadable files, failures and roles stay actionable', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    const receiptId = await f.upload('Printer paper', await receiptPdf('Paper ream total GBP 12.50'), 'application/pdf')
    const without = await f.suggest(receiptId)
    assert.equal(without.blocked, 'no_categories')
    const office = await f.label({ action: 'create', group: 'category', kind: 'expense', name: 'Office supplies' })

    f.state.model = { ...f.model, apiKey: undefined }
    assert.equal((await f.suggest(receiptId)).blocked, 'no_model')
    f.state.model = { ...f.model, modelName: 'stub-text' }
    const picture = await f.upload('Photo of a receipt')
    assert.equal((await f.suggest(picture)).blocked, 'model_cannot_read_images')
    assert.equal((await f.category(receiptId)).blocked, null, 'a PDF with text needs no vision')
    f.state.model = f.model

    const blank = await f.upload('Scan', await receiptPdf(), 'application/pdf')
    assert.equal((await f.suggest(blank)).suggestion?.state, 'unreadable')
    assert.equal(f.stub.requests.length, 0, 'nothing without readable content is sent')

    f.stub.replies(async () => ({ status: 500, content: '' }))
    assert.equal((await f.suggest(receiptId)).suggestion?.state, 'failed')
    const afterFailure = f.stub.requests.length
    await f.suggest(receiptId)
    assert.equal(f.stub.requests.length, afterFailure, 'opening a failed receipt does not ask again')
    f.stub.replies(async () => ({ status: 200, content: 'not json' }))
    assert.equal((await f.suggest(receiptId, true)).suggestion?.state, 'failed')
    f.stub.reads({ readable: true, categoryIndex: 4, reason: 'Unlisted', supplier: null, date: 'soon',
      total: '12,50', currency: 'GBP' })
    const unmatched = await f.suggest(receiptId, true)
    assert.equal(unmatched.suggestion?.state, 'no_match')
    assert.deepEqual(unmatched.suggestion?.read, { supplier: null, date: null, money: null })
    assert.ok(f.stub.requests.at(-1)!.includes('Paper ream total GBP 12.50'), 'the PDF text is sent')
    assert.ok(!f.stub.requests.at(-1)!.includes('image_url'))

    await f.save({ action: 'editReceipt', receiptId, expectedRevision: 1, label: 'Paper for the printer',
      date: '2024-01-15', supplierId: null, money: { currency: 'GBP', amount: '12.50' } })
    assert.equal((await f.category(receiptId)).suggestion?.current, false)
    let release!: () => void
    const held = new Promise<void>(done => { release = done })
    f.stub.replies(async () => {
      await held
      return { status: 200, content: JSON.stringify({ ...taxi, categoryIndex: 0 }) }
    })
    const calls = f.stub.requests.length
    const slow = f.suggest(receiptId)
    while (f.stub.requests.length === calls) await new Promise(done => setTimeout(done, 20))
    assert.equal((await f.suggest(receiptId, true)).suggestion?.state, 'running')
    assert.equal(f.stub.requests.length, calls + 1, 'one reading is in flight for one input')
    release()
    assert.equal((await slow).suggestion?.category?.id, office)

    // A process that stopped mid-call leaves its claim behind.
    await f.db.$executeRaw`UPDATE finance_cash_receipt_suggestions
      SET state = 'running', category_id = NULL, reason = NULL, read_facts = NULL,
        requested_at = now() - interval '10 minutes' WHERE receipt_id = ${receiptId}::uuid AND state = 'suggested'`
    assert.equal((await f.category(receiptId)).suggestion?.current, false, 'an abandoned request is not current')
    f.stub.reads({ ...taxi, categoryIndex: 0 })
    assert.equal((await f.suggest(receiptId)).suggestion?.state, 'suggested')

    f.state.actor = f.actors.reader
    const read = await f.category(receiptId)
    assert.deepEqual([read.write, read.editable, read.categories.length], [false, false, 0])
    assert.equal(read.suggestion?.category?.id, office)
    const asked = f.stub.requests.length
    assert.equal((await f.requestSuggestion(picture)).statusCode, 403)
    assert.equal((await f.send({ action: 'categoriseReceipt', receiptId, expectedRevision: 2,
      entryId: null, categoryId: office })).statusCode, 403)
    f.state.actor = f.actors.sibling
    assert.equal((await f.app.inject('/api/v1/finance/cash/receipts/' + receiptId + '/category')).statusCode, 404)
    assert.equal((await f.requestSuggestion(receiptId)).statusCode, 404)
    assert.equal(f.stub.requests.length, asked)

    f.state.actor = f.actors.writer
    const disguised = await f.send({ action: 'receipt', label: 'Not a picture', date: '2024-01-15', supplierId: null,
      money: { currency: 'GBP', amount: '1.00' }, filename: 'notes.png', mime: 'image/png',
      original: Buffer.from('plain text').toString('base64') })
    assert.equal(disguised.statusCode, 400)
    assert.equal(disguised.json().error.code, 'FINANCE_CASH_RECEIPT_FILE')
  } finally { await f.close() }
})

test('scan reads printed fields before saving, checks edit permission and stores only reviewed values', { skip }, async () => {
  const f = await createReceiptCategoryFixture()
  try {
    const path = '/api/v1/finance/cash/receipts/scan'
    // A valid seven-MiB private ancillary PNG chunk exercises both upload limits and metadata removal for vision.
    const chunk = Buffer.alloc(7 * 1024 * 1024)
    chunk.writeUInt32BE(chunk.length - 12)
    chunk.write('npXt', 4)
    chunk.write('private-camera-metadata', 8)
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
    const original = Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]).toString('base64')
    const source = { filename: 'personal-photo.png', mime: 'image/png' as const, original }
    f.state.actor = f.actors.reader
    assert.equal((await f.post(path, source)).statusCode, 403)
    assert.equal(f.stub.requests.length, 0)
    f.state.actor = f.actors.writer
    f.stub.reads({ ...taxi, vatAmount: '2.15' })
    const response = await f.post(path, source)
    assert.equal(response.statusCode, 200)
    assert.deepEqual(response.json().data, { organizationId: f.org.id, teamId: f.team.id,
      facts: { supplier: 'City Cabs', date: '2024-01-14', money: { currency: 'GBP', amount: '12.50' }, vatAmount: '2.15' } })
    assert.ok(f.stub.requests[0]?.includes('data:image/jpeg;base64,'))
    assert.ok(!f.stub.requests[0]?.includes(source.filename))
    assert.equal(await f.db.financeCashBook.count({ where: { teamId: f.team.id } }), 0)
    const command = { ...source, action: 'receipt' as const, date: taxi.date, label: 'Taxi', supplierId: null,
      merchant: 'City Cabs Ltd', vatAmount: '2.08', money: { currency: 'GBP' as const, amount: '12.50' } }
    const id = await f.save(command)
    assert.equal(await f.save(command), id)
    assert.equal((await f.send({ ...command, vatAmount: '2.15' })).statusCode, 409)
    const detail = await f.detail(id)
    assert.equal(detail.merchant, command.merchant)
    assert.equal(detail.vatAmount, command.vatAmount)
    assert.equal(detail.status, 'unposted')
    const v2 = await f.app.inject({ url: '/api/v1/finance/cash/receipts/' + id,
      headers: { 'x-nessie-finance-receipt-detail': '2' } })
    assert.equal(v2.json().data.contractVersion, 2)
    assert.equal('vatAmount' in v2.json().data, false)
    assert.equal('merchant' in v2.json().data, false)
  } finally { await f.close() }
})
