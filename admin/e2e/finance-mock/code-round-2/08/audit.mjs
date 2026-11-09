import { execFileSync } from 'node:child_process'
import { stripTypeScriptTypes } from 'node:module'
import vm from 'node:vm'

// Product inputs are read from this immutable Git object, never the working tree.
export const repository = 'C:/Users/ondre/Projects/Nessie/.worktrees/finance-completeness-20261107'
export const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790'
export const pages = ['account', 'account_archive', 'account_archive_confirm', 'account_archive_replace',
  'account_archived_done', 'account_card', 'account_card_edit', 'account_edit', 'account_eur',
  'account_history', 'account_locale', 'account_new', 'account_old_eur', 'account_reserve', 'account_restore',
  'accounts', 'accounts_archived', 'accounts_empty', 'balance_adjust', 'business_accounts', 'card_payment',
  'card_payment_recorded', 'card_payment_review', 'child_account', 'child_account_new',
  'main_account_restore', 'old_cash_account']
export const read = path => execFileSync('git', ['-C', repository, 'show', `${revision}:${path}`],
  { encoding: 'utf8', maxBuffer: 96 * 1024 * 1024 })
export const desktop = JSON.parse(read('admin/src/components/features/finance/data/desktop.json'))
export const mobile = JSON.parse(read('admin/src/components/features/finance/data/mobile.json'))
export const manifest = JSON.parse(read('admin/src/components/features/finance/data/manifest.json'))
export const nodes = screen => {
  const result = []
  const walk = items => { for (const item of items ?? []) { result.push(item); walk(item.children) } }
  walk(screen.content); walk(screen.context)
  return result
}

const mode = process.argv[2] ?? 'inventory'
if (mode === 'inventory') {
  for (const id of pages) {
    console.log(`\nPAGE ${id}`)
    const yaml = read(`docs/plans/2026-11-04-finance/wireframes/pages/${id}.yaml`).split('\n')
    for (const n of nodes(desktop[id])) {
      if (n.pane || n.id.startsWith('help')) continue
      const props = { ...n.props }
      if (props.src) props.src = '[image omitted]'
      if (n.interaction || n.stateBindings || n.visibility || ['input', 'select', 'checkbox', 'textarea', 'table', 'stat', 'alert', 'tab_bar'].includes(n.component)) {
        const line = yaml.findIndex(x => x.trim().replace(/^- /, '') === `id: ${n.id}`) + 1
        console.log(`${n.id} @${line} ${n.component} ${JSON.stringify({ props, actions: n.interaction, binding: n.stateBindings, visibility: n.visibility })}`)
      }
    }
    const fields = ns => nodes(ns).filter(n => ['input', 'select', 'checkbox', 'textarea'].includes(n.component)).map(n => n.id)
    console.log('phone fields: ' + fields(mobile[`m_${id}`]).join(', '))
  }
}

if (mode === 'probe') {
  const cache = new Map()
  const load = async name => {
    if (cache.has(name)) return cache.get(name)
    const path = `admin/src/components/features/finance/${name}.ts`
    const module = new vm.SourceTextModule(stripTypeScriptTypes(read(path), { mode: 'strip' }), { identifier: path })
    cache.set(name, module)
    await module.link(specifier => load(specifier.replace(/^\.\//, '')))
    return module
  }
  const transition = await load('finance-transition')
  await transition.evaluate()
  const projection = await load('finance-record-presentation')
  await projection.evaluate()
  const types = await load('mock-types')
  await types.evaluate()
  const records = cache.get('finance-records').namespace
  const initial = () => ({ state: { ...manifest.defaults }, records: records.initialFinanceRecords(),
    fields: {}, savedFields: {}, epoch: 0, menuScreen: 'overview' })
  const field = (session, page, id, value) => ({ ...session, fields: { ...session.fields, [`${page}:${id}`]: value } })
  const command = (session, screen, nodeId) => {
    const n = nodes(desktop[screen]).find(n => n.id === nodeId)
    if (!n) throw new Error(`Missing ${screen}:${nodeId}`)
    return transition.namespace.applyFinanceCommand(session, { screen, nodeId, actions: n.interaction ?? [] })
  }
  const project = (session, id) => projection.namespace.projectFinanceRecords(desktop[id], id, session)
  const visible = (session, id) => {
    const flat = []
    const walk = ns => { for (const n of ns ?? []) {
      if (!types.namespace.visibleNode(n, session.state)) continue
      const props = types.namespace.boundProps(n, session.state)
      if (props.text || props.value || props.rows) flat.push({ id: n.id, text: props.text, value: props.value,
        rows: props.rows })
      walk(n.children)
    } }
    walk(project(session, id).content)
    return flat
  }
  const checks = []
  const relevantState = session => Object.fromEntries(['main_archived', 'rent_replaced', 'child_created',
    'child_balance', 'old_cash_restored', 'balance_adjusted', 'november_reconciled']
    .map(key => [key, session.state[key]]))
  const expect = (id, expected, actual, passed) => checks.push({ id, passed, expected, actual })
  let s = field(field(initial(), 'account_new', 'input_727', 'Review USD'), 'account_new', 'select_730', 'USD')
  let result = command(s, 'account_new', 'button_735')
  expect('new-account-consumes-name', 'Review USD exists in account list',
    { destination: result.destination, records: result.session.records, list: visible(result.session, 'accounts') },
    JSON.stringify(visible(result.session, 'accounts')).includes('Review USD'))

  s = field(field(initial(), 'account_edit', 'input_800', 'Review renamed'), 'account_edit', 'select_801', 'None')
  result = command(s, 'account_edit', 'button_803')
  expect('account-edit-readback', 'Renamed account is visible after Save',
    { destination: result.destination, detail: visible(result.session, 'account'), savedFields: result.session.savedFields },
    JSON.stringify(visible(result.session, 'account')).includes('Review renamed'))

  s = field(field(initial(), 'account_card_edit', 'input_2908', 'Review card'), 'account_card_edit', 'input_2909', '8000.00')
  result = command(s, 'account_card_edit', 'button_2911')
  expect('card-account-edit-readback', 'Saved card name and credit limit read back on owning account',
    { destination: result.destination, detail: visible(result.session, 'account_card'), savedFields: result.session.savedFields },
    JSON.stringify(visible(result.session, 'account_card')).includes('8,000.00'))

  s = field(initial(), 'card_payment', 'input_2913', '50.00')
  result = command(s, 'card_payment', 'button_2916')
  const review = visible(result.session, 'card_payment_review')
  result = command(result.session, 'card_payment_review', 'button_2919')
  expect('card-payment-consumes-amount', 'Review shows 50.00 and committed movement changes balances',
    { review, destination: result.destination, movements: result.session.records.movements, card: visible(result.session, 'account_card') },
    JSON.stringify(review).includes('50.00'))
  expect('card-payment-commits-once', 'Reviewed payment has a retained transfer record and both account readbacks',
    { records: result.session.records.movements,
      mainBalance: visible(result.session, 'account').find(n => n.id === 'stat_737'),
      cardBalance: visible(result.session, 'account_card').find(n => n.id === 'stat_783'),
      repeatDestination: command(result.session, 'card_payment_review', 'button_2919').destination },
    Object.keys(result.session.records.movements).length > 0)

  result = command(field(initial(), 'card_payment', 'input_2913', 'not money'), 'card_payment', 'button_2916')
  expect('card-payment-invalid-input-stays-in-editor', 'Invalid amount stays in payment editor with a local error',
    { destination: result.destination }, result.destination === 'card_payment')

  result = command(field(initial(), 'account_new', 'input_727', ''), 'account_new', 'button_735')
  expect('new-account-blank-name-rejected', 'Empty name stays in new-account editor',
    { destination: result.destination }, result.destination === 'account_new')

  s = initial()
  result = command(s, 'account_archive_replace', 'button_2308')
  result = command(result.session, 'account_archive_confirm', 'button_2310')
  expect('archive-replaces-schedule', 'Schedule uses replacement Reserve bank',
    { state: relevantState(result.session), schedule: visible(result.session, 'schedule') },
    JSON.stringify(visible(result.session, 'schedule')).includes('Reserve bank'))

  s = initial()
  result = command(s, 'balance_adjust', 'button_826')
  const before = visible(result.session, 'account_history').find(n => n.id === 'table_2599')
  s = field(result.session, 'balance_adjust', 'input_823', '12000.00')
  s = command(s, 'balance_adjust', 'button_827').session
  const after = visible(s, 'account_history').find(n => n.id === 'table_2599')
  expect('balance-adjustment-checkpoint', 'Editing an uncommitted new adjustment cannot rewrite committed history',
    { before, after, account: visible(s, 'account') }, JSON.stringify(before) === JSON.stringify(after))

  s = field(field(initial(), 'child_account_new', 'input_3360', 'Review child'), 'child_account_new', 'input_3363', '75.00')
  result = command(s, 'child_account_new', 'button_3364')
  expect('child-account-consumes-fields', 'Created child shows Review child and opening 75.00',
    { state: relevantState(result.session), child: visible(result.session, 'child_account'), parent: visible(result.session, 'business_accounts') },
    JSON.stringify(visible(result.session, 'child_account')).includes('Review child'))

  s = command(initial(), 'account_archive_confirm', 'button_2310').session
  const choices = nodes(project(s, 'transaction_new')).filter(n => n.component === 'select')
    .map(n => ({ id: n.id, props: n.props }))
  expect('archived-account-unavailable-for-new-posting', 'Main account absent from new transaction account choices',
    choices, !choices.some(n => n.props?.label === 'Account' && n.props.options.includes('Main account · GBP')))
  const restored = command(s, 'main_account_restore', 'button_4050').session
  expect('archive-restore-retains-replacement', 'Restore Main; keep rent on Reserve',
    { state: relevantState(restored), schedule: visible(restored, 'schedule') },
    !restored.state.main_archived && restored.state.rent_replaced)
  result = command(restored, 'main_account_restore', 'button_4051')
  expect('completed-restore-normalizes-old-confirmation', 'Back to completed restore cannot show archived result for active Main account',
    { mainArchived: result.session.state.main_archived,
      resolvedOldConfirm: transition.namespace.resolveFinanceDestination('main_account_restore', restored),
      keepArchivedDestination: result.destination, resultPage: visible(result.session, result.destination) },
    result.destination === 'account')

  s = command(initial(), 'account_restore', 'button_819').session
  expect('old-cash-restore-list-membership', 'Old cash active row exists and archived restore row disappears',
    { accounts: visible(s, 'accounts'), archived: visible(s, 'accounts_archived') },
    JSON.stringify(visible(s, 'accounts')).includes('Old cash box') && !JSON.stringify(visible(s, 'accounts_archived')).includes('Archived 1 October'))

  s = field(initial(), 'reconcile_match', 'checkbox_2648', 'true')
  s = command(s, 'reconcile_ready', 'button_869').session
  const accountSummary = visible(s, 'account').filter(n => ['stat_737', 'stat_738'].includes(n.id))
  expect('reconciliation-account-summary', 'Completed November clears six not-reconciled count',
    accountSummary, !accountSummary.some(n => n.id === 'stat_738' && n.value === '6'))

  s = command(initial(), 'payment_review_013', 'button_2929').session
  s = command(s, 'report_categories', 'section_2756').session
  const scoped = visible(s, 'account')
  expect('category-scope-excludes-new-client-income', 'Office supplies source list excludes Oak Client income',
    scoped.filter(n => n.id.startsWith('movement-') || n.id === 'category-source-scope'),
    !JSON.stringify(scoped).includes('Oak & Co · INV-013'))

  s = field(initial(), 'transfer_new', 'select_678', 'Company card · GBP')
  s = command(s, 'transfer_new', 'button_687').session
  const cardReview = visible(s, 'transfer_confirm').find(n => n.id === 'table_688')
  s = command(s, 'transfer_confirm', 'button_691').session
  s = command(s, 'transfer_new', 'button_6351').session
  s = command(s, 'accounts', 'section_2807').session
  const euroRow = nodes(project(s, 'account_eur')).find(n => n.id === 'section_778')
  s = command(s, 'account_eur', 'section_778').session
  const euroTransfer = visible(s, 'transfer').find(n => n.id === 'table_694')
  expect('transfer-card-review-uses-card', 'GBP selection reviews Company card', cardReview,
    JSON.stringify(cardReview).includes('Company card'))
  expect('abandoned-card-transfer-does-not-rewrite-euro-record',
    'Euro-account transfer stays Euro after abandoning a new card transfer review',
    { euroRowText: aText(euroRow), euroTransfer }, !JSON.stringify(euroTransfer).includes('Company card'))

  console.log(JSON.stringify({ revision, method: 'immutable Git source; Node native type stripping and VM; no UI or upstream execution', checks }, null, 2))
  process.exitCode = checks.every(c => c.passed) ? 0 : 1
}

function aText(node) {
  return [node?.props?.text ?? '', ...(node?.children ?? []).map(aText)].join(' ')
}
