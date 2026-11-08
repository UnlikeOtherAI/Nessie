// Read-only audit of immutable Finance source. No imports from a mutable worktree.
// Run: node --experimental-vm-modules <this-file> inspect|probe
const { execFileSync } = require('node:child_process')
const { stripTypeScriptTypes } = require('node:module')
const vm = require('node:vm')
const path = require('node:path').posix
const repo = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
const root = 'admin/src/components/features/finance/'
const pages = ['child_transaction_new', 'child_transactions', 'income_new', 'income_saved',
  'transaction_delete', 'transaction_edit', 'transaction_location', 'transaction_new',
  'transaction_split', 'transfer', 'transfer_confirm', 'transfer_new']
const read = file => execFileSync('git', ['-C', repo, 'show', `${revision}:${file}`],
  { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
const desktop = JSON.parse(read(root + 'data/desktop.json'))
const mobile = JSON.parse(read(root + 'data/mobile.json'))
const manifest = JSON.parse(read(root + 'data/manifest.json'))
const flatten = nodes => nodes.flatMap(node => [node, ...flatten(node.children ?? [])])
const find = (screen, id) => flatten(desktop[screen].content).find(node => node.id === id)
const safe = value => JSON.parse(JSON.stringify(value, (key, item) => key === 'src' ? '<omitted>' : item))
if (process.argv[2] === 'inspect') {
  for (const id of process.argv[3]?.split(',') ?? pages) {
    console.log(`PAGE ${id}`)
    for (const node of flatten([...desktop[id].context, ...desktop[id].content])) {
      if (['paragraph', 'table', 'input', 'select', 'checkbox', 'button', 'upload', 'textarea', 'image', 'alert'].includes(node.component)) {
        console.log(JSON.stringify(safe(node), (key, item) => key === 'children' ? undefined : item))
      }
    }
    const controls = data => flatten(data.content).filter(n => ['input', 'select', 'checkbox', 'button'].includes(n.component))
      .map(n => n.id)
    console.log('PHONE-ONLY CONTROL IDS', controls(mobile['m_' + id]).filter(n => !controls(desktop[id]).includes(n)))
  }
}
if (process.argv[2] === 'source') {
  const file = process.argv[3]
  const start = Number(process.argv[4] ?? 1)
  const end = Number(process.argv[5] ?? 500)
  read(file).split('\n').forEach((line, index) => {
    if (index + 1 >= start && index + 1 <= end) console.log(`${index + 1}: ${line}`)
  })
}
if (['ez', 'rio'].includes(process.argv[2])) {
  const ez = process.argv[2] === 'ez'
  const args = ez ? ['--git-dir=' + repo + '/.artifacts/benchmarks/ezbookkeeping.git']
    : ['-C', 'C:/Users/ondre/Projects/receiptsinorder.com']
  const pin = ez ? 'ec335702d633074e8963a9a7e81123c910d73992' : '8ab43b823902270d9e891396360b607b0309c3e1'
  const lines = execFileSync('git', [...args, 'show', `${pin}:${process.argv[3]}`],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).split('\n')
  lines.forEach((line, index) => {
    if (index + 1 >= Number(process.argv[4] ?? 1) && index + 1 <= Number(process.argv[5] ?? 200)) {
      console.log(`${index + 1}: ${line}`)
    }
  })
}

// Use native Node TypeScript erasure and VM module linking. Product source remains in memory.
const modules = new Map()
const context = vm.createContext({ Intl, console })
async function load(file) {
  if (modules.has(file)) return modules.get(file)
  const module = new vm.SourceTextModule(stripTypeScriptTypes(read(file)), { context, identifier: file })
  modules.set(file, module)
  await module.link(async (specifier, parent) => {
    const target = path.normalize(path.join(path.dirname(parent.identifier), specifier))
    return load(target.endsWith('.ts') ? target : target + '.ts')
  })
  return module
}
async function main() {
  if (process.argv[2] !== 'probe') return
  const transition = await load(root + 'finance-transition.ts')
  const records = await load(root + 'finance-records.ts')
  const projection = await load(root + 'finance-record-presentation.ts')
  const inventory = await load(root + 'finance-inventory.ts')
  await transition.evaluate()
  await projection.evaluate()
  await inventory.evaluate()
  const { applyFinanceCommand } = transition.namespace
  const { initialFinanceRecords } = records.namespace
  const { projectFinanceRecords } = projection.namespace
  const initial = () => ({ fields: {}, savedFields: {}, state: { ...manifest.defaults },
    epoch: 0, menuScreen: 'overview', records: initialFinanceRecords() })
  const field = (session, screen, id, value) => ({ ...session,
    fields: { ...session.fields, [`${screen}:${id}`]: value } })
  const act = (session, screen, id) => applyFinanceCommand(session,
    { screen, nodeId: id, actions: find(screen, id).interaction ?? [] })
  const node = (screen, session, id) => flatten(projectFinanceRecords(desktop[screen], screen, session).content)
    .find(n => n.id === id)
  const results = []
  const add = (id, expected, actual) => results.push({ id, expected, actual })
  let session = initial()
  for (const [id, value] of Object.entries({ select_617: 'Income', input_618: 'Probe payer',
    select_619: 'Euro account · EUR', input_621: '99.25', input_622: '2026-11-06',
    select_624: 'Client income', input_625: 'PROBE-1', input_626: 'Probe note', input_627: 'ProbeTag' })) {
    session = field(session, 'transaction_new', id, value)
  }
  let result = act(session, 'transaction_new', 'button_634')
  add('new-transaction', 'An incoming EUR99.25 Probe payer record, read back with all entered values',
    { destination: result.destination, movements: result.session.records.movements,
      detail: node('transaction', result.session, 'table_604').props.rows,
      amountLabel: node('transaction_new', session, 'input_621').props.label })

  session = initial()
  for (const [id, value] of Object.entries({ input_638: '135.25', input_639: '2026-11-06',
    select_641: 'Travel', select_642: 'Company card · GBP', input_643: 'Probe note', input_644: 'ProbeTag' })) {
    session = field(session, 'transaction_edit', id, value)
  }
  result = act(session, 'transaction_edit', 'button_645')
  add('edit-transaction', 'Saved amount/account/date/category/note/tags become the same record readback',
    { destination: result.destination, savedFields: result.session.savedFields,
      detail: node('transaction', result.session, 'table_604').props.rows })
  session = field(result.session, 'transaction_edit', 'input_638', '999.00')
  result = act(session, 'transaction_edit', 'button_646')
  add('cancel-edit', 'Reopening after Cancel restores the saved 135.25 checkpoint',
    { reopenedAmount: result.session.fields['transaction_edit:input_638'],
      savedAmount: result.session.savedFields['transaction_edit:input_638'], destination: result.destination })

  session = field(initial(), 'income_new', 'input_2204', 'New income payer')
  session = field(session, 'income_new', 'input_2205', '444.44')
  session = field(session, 'income_new', 'input_2206', '2026-11-06')
  result = act(session, 'income_new', 'button_2208')
  add('income', 'One inspectable 444.44 income from New income payer on 6 November',
    { destination: result.destination, movements: result.session.records.movements,
      readback: node('income_saved', result.session, 'paragraph_2209').props.text,
      secondClick: act(result.session, 'income_new', 'button_2208').session.records.movements })

  session = act(initial(), 'child_account_new', 'button_3364').session
  session = field(session, 'child_transaction_new', 'input_3369', 'Stationery Store')
  session = field(session, 'child_transaction_new', 'input_3370', '11.50')
  result = act(session, 'child_transaction_new', 'button_3372')
  add('child-purchase', 'Studio cash records Stationery Store -11.50 and updates its grouped balance',
    { destination: result.destination, balance: result.session.state.child_balance,
      row: node('child_transactions', result.session, 'paragraph_3380').props.text,
      repeatedBalance: act(result.session, 'child_transaction_new', 'button_3372').session.state.child_balance })

  session = field(initial(), 'transaction_location', 'input_665', 'Berlin office')
  result = act(session, 'transaction_location', 'button_668')
  const removed = act(result.session, 'transaction_location', 'button_669')
  add('location', 'Save exposes the chosen place on transaction; Remove clears it from saved and reopened state',
    { saveDestination: result.destination, records: result.session.records,
      removalDestination: removed.destination,
      reopenedPlace: removed.session.fields['transaction_location:input_665'],
      detailHasLocation: JSON.stringify(projectFinanceRecords(desktop.transaction, 'transaction', result.session)).includes('Berlin office') })

  session = field(initial(), 'transaction_split', 'input_654', '12.00')
  session = field(session, 'transaction_split', 'input_657', '12.60')
  session = field(session, 'transaction_split', 'select_655', 'Travel')
  session = field(session, 'transaction_split', 'select_658', 'Tips')
  result = act(session, 'transaction_split', 'button_662')
  add('harbour-split-wrong-record', 'Harbour retains 12 Travel +12.60 Tips; OfficeLab is untouched',
    { destination: result.destination, officeFlag: result.session.state.office_split_saved,
      officeReadback: node('transaction', result.session, 'saved-office-split')?.props.text,
      harbourHasSavedSplit: JSON.stringify(projectFinanceRecords(desktop.harbour_transaction,
        'harbour_transaction', result.session)).includes('12.60') })
  session = initial()
  session = act(session, 'office_split', 'button_662').session
  const before = node('transaction', session, 'saved-office-split').props.text
  session = field(session, 'office_split', 'input_654', '1.00')
  result = act(session, 'office_split', 'button_8598')
  add('split-unsaved-readback', 'A saved allocation remains 100+20 until another valid Save',
    { before, afterBack: node('transaction', result.session, 'saved-office-split').props.text })
  session = field(initial(), 'transaction_split', 'input_654', '999.999')
  add('invalid-split', 'Invalid precision/over-allocation blocks Save and updates remaining total',
    { remaining: node('transaction_split', session, 'paragraph_661').props.text,
      destination: act(session, 'transaction_split', 'button_662').destination })

  session = initial()
  for (const [id, value] of Object.entries({ input_680: '200.00', input_681: '220.00',
    input_683: '3.25', input_684: '2026-11-06' })) session = field(session, 'transfer_new', id, value)
  result = act(session, 'transfer_new', 'button_687')
  const recorded = act(result.session, 'transfer_confirm', 'button_690')
  add('eur-transfer', 'Review and recorded linked entries retain 200 GBP/220 EUR/3.25 fee/6 November',
    { review: node('transfer_confirm', result.session, 'table_688').props.rows,
      detail: node('transfer', recorded.session, 'table_694').props.rows,
      date: node('transfer', recorded.session, 'badge_693').props.text,
      effectiveRate: node('transfer', recorded.session, 'paragraph_695').props.text,
      committedRecordsChanged: JSON.stringify(recorded.session.records) !== JSON.stringify(initial().records) })

  session = field(initial(), 'transfer_new', 'select_678', 'Company card · GBP')
  session = field(session, 'transfer_new', 'input_681', '99.00')
  result = act(session, 'transfer_new', 'button_687')
  const defaultCard = node('transfer_confirm', result.session, 'table_688').props.rows
  const committed = act(result.session, 'transfer_confirm', 'button_690').session
  session = field(committed, 'transfer_new', 'input_680', '777.00')
  session = act(session, 'transfer_new', 'button_6351').session
  add('card-transfer-ignored-received-and-unsaved-readback', 'Same-currency amount is consistent and saved result stays committed',
    { editorReceivedField: session.fields['transfer_new:input_681'], defaultCard,
      afterUnsavedEdit: node('transfer', session, 'table_694').props.rows })

  const invalidRoutes = []
  for (const [screen, fieldId, actionId] of [
    ['transaction_new', 'input_621', 'button_634'], ['transaction_edit', 'input_638', 'button_645'],
    ['income_new', 'input_2205', 'button_2208'], ['child_transaction_new', 'input_3370', 'button_3372'],
    ['transfer_new', 'input_680', 'button_687']]) {
    invalidRoutes.push({ screen, amount: 'not money',
      destination: act(field(initial(), screen, fieldId, 'not money'), screen, actionId).destination })
  }
  add('invalid-inputs', 'Malformed amount stays in editor with a useful error', invalidRoutes)

  session = { ...initial(), state: { ...initial().state, evidence_linked: true, office_review_linked: true } }
  result = act(session, 'transaction_delete', 'button_651')
  const deleted = act(session, 'transaction_delete', 'button_650')
  const rowsToTransaction = screen => flatten(projectFinanceRecords(desktop[screen], screen, deleted.session).content)
    .filter(n => n.component === 'section' && n.interaction?.some(a => a.targetRoute === 'transaction')).length
  add('deletion-main-and-secondary-surfaces', 'Keep changes nothing; Remove hides this movement everywhere, retaining receipt source',
    { keepFlag: result.session.state.ledger_office_deleted ?? false,
      deleteFlag: deleted.session.state.ledger_office_deleted, evidence: deleted.session.state.evidence_linked,
      officeReviewLinked: deleted.session.state.office_review_linked,
      ordinary: rowsToTransaction('transactions'), account: rowsToTransaction('account'),
      dayList: rowsToTransaction('transactions_day'),
      tagRowSurvives: flatten(projectFinanceRecords(desktop.transactions_tag, 'transactions_tag', deleted.session).content)
        .some(n => n.interaction?.some(a => a.targetRoute === 'tag_studio_transaction')),
      tagDetailDestination: transition.namespace.resolveFinanceDestination('tag_studio_transaction', deleted.session),
      tagDetailAmount: node('tag_studio_transaction', deleted.session, 'table_604').props.rows[2].c1,
      sourceSurvives: flatten(projectFinanceRecords(desktop.receipt_source, 'receipt_source', deleted.session).content)
        .some(n => n.component === 'image' && n.props.src.startsWith('data:image/')),
      saveNewAfterDeleteDestination: act(deleted.session, 'transaction_new', 'button_634').destination })
  const canonical = inventory.namespace.financeInventory(desktop, mobile)
  add('canonical-phone-financial-fields', 'Every assigned page uses the same financial content on phone and desktop',
    pages.map(id => ({ id, identicalBody: JSON.stringify(canonical['m_' + id].content) === JSON.stringify(desktop[id].content) })))
  console.log(JSON.stringify({ revision, node: process.version, cases: results }, null, 2))
}
main().catch(error => { console.error(error); process.exitCode = 1 })
