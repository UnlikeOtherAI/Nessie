/** Both the installed app and the hosted shell must recognise a Finance address.
 * A new screen gets a new capability so old builds keep their working presenter. */
export const NATIVE_FINANCE_SECTIONS = [
  'menu',
  'monthEnd',
  'ledger',
  'movement',
  'labels',
  'reports',
  'reporting',
  'bookReceipt',
  'cashPlans',
  'payables',
  'bank',
  'banks',
  'customers',
  'drafts',
  'preparations',
  'documents',
  'settlements',
  'compliance',
  'businesses',
  'access',
  'payrollSetup',
  'issuer',
  'payroll',
  'receipts', 'expenseReview', 'ownPayslips', 'ownDetails', 'time', 'home', 'cash', 'cashEdit', 'cashLookup',
] as const
export type NativeFinanceSection = typeof NATIVE_FINANCE_SECTIONS[number]

export function nativeFinanceSection(address: string, besideList = false): NativeFinanceSection | null {
  if (/[#\\\u0000-\u001f]/.test(address)) return null
  const [path, search] = address.split(/\?(.*)/s, 2)
  const params = new URLSearchParams(search)
  const only = (...keys: string[]) => {
    for (const name of params.keys()) if (!keys.includes(name) || params.getAll(name).length !== 1) return false
    return true
  }
  if (path === '/finance' && only('entityId')) return besideList ? 'home' : 'menu'
  if (path === '/finance/live' && only('entityId')) return 'home'
  if (path === '/finance/live/month-end' && only('month', 'entityId')
    && (!params.has('month') || /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(params.get('month') ?? ''))) return 'monthEnd'
  if (path && ledgerAddress(path, params, only)) return 'ledger'
  if (path?.startsWith('/finance/live/cash/transactions/') && only('proposal', 'entityId')
    && financeId(path.slice('/finance/live/cash/transactions/'.length))
    && (!params.has('proposal') || financeId(params.get('proposal')))) return 'movement'
  if ((path === '/finance/live/cash/transactions' || path === '/finance/live/cash/accounts')
    && only('proposal', 'entityId') && financeId(params.get('proposal'))) return 'movement'
  if (path === '/admin/finance' && params.get('section') === 'labels' && only('section', 'entityId')) return 'labels'
  if (path === '/finance/live/cash/reports' && reportAddress(params, only)) return 'reports'
  if (path === '/finance/live/cash/preferences' && only('entityId', 'ratePage', 'rateFrom', 'rateTo', 'rateDate')
    && validFinancePage(params.get('ratePage')) && orderedDays(params, 'rateDate')
    && ['rateFrom', 'rateTo'].every(key => !params.has(key) || financeCurrencies.includes(params.get(key) ?? ''))) {
    // The web page redirects this retired address to the reporting settings (FinanceSettingsRedirect).
    return 'reporting'
  }
  if (path === '/admin/finance' && params.get('section') === 'reporting'
    && only('section', 'entityId', 'ratePage', 'rateFrom', 'rateTo', 'rateDate')
    && validFinancePage(params.get('ratePage')) && orderedDays(params, 'rateDate')
    && ['rateFrom', 'rateTo'].every(key => !params.has(key) || financeCurrencies.includes(params.get(key) ?? ''))) {
    return 'reporting'
  }
  const receiptRoot = '/finance/live/cash/receipts'
  if (path === receiptRoot + '/edit/receipt' && validFinancePage(params.get('page'))
    && cashList(receiptRoot, params, only)) return 'bookReceipt'
  if (path?.startsWith(receiptRoot + '/') && financeId(path.slice(receiptRoot.length + 1))
    && only('entityId', 'proposal', 'page') && validFinancePage(params.get('page'))
    && (!params.has('proposal') || financeId(params.get('proposal')))) return 'bookReceipt'
  if (path && cashPlanAddress(path, params, only)) return 'cashPlans'
  const supplierRoot = '/finance/live/cash/suppliers/'
  if (path?.startsWith(supplierRoot) && validFinancePage(params.get('page'))) {
    if (path === supplierRoot + 'bills' && only('page', 'since', 'until', 'entityId')
      && orderedDays(params, 'since')) return 'payables'
    if (financeId(path.slice(supplierRoot.length)) && only('page', 'bill', 'proposal', 'entityId')
      && ['bill', 'proposal'].every(key => !params.has(key) || financeId(params.get(key)))) return 'payables'
  }
  if (path && bankAddress(path, params, only)) return 'bank'
  if (path === '/admin/finance' && (params.get('section') ?? 'banks') === 'banks'
    && only('section', 'entityId', 'bankReturn') && (!params.has('bankReturn') || financeId(params.get('bankReturn')))) {
    return 'banks'
  }
  if (path === '/finance/live/clients' && only('role', 'entityId')
    && ['business', 'person'].includes(params.get('role') ?? 'business')) return 'customers'
  if (path?.startsWith('/finance/live/clients/') && only('entityId') && customerAddress(path)) return 'customers'
  if (path && draftAddress(path, params, only)) return 'drafts'
  if (path && preparationAddress(path, params, only)) return 'preparations'
  if (path && issuedAddress(path, params, only)) return 'documents'
  if (path && settlementAddress(path, params, only)) return 'settlements'
  if (path === '/finance/live/compliance' && only('entityId', 'tab')
    && ['deadlines', 'registers', 'catalogue'].includes(params.get('tab') ?? 'deadlines')) return 'compliance'
  if (path === '/admin/finance' && params.get('section') === 'entities' && only('section', 'entityId')) {
    return 'businesses'
  }
  if (path === '/admin/finance' && params.get('section') === 'access' && only('section', 'entityId')) return 'access'
  if (path === '/admin/finance' && params.get('section') === 'payroll' && only('section', 'entityId')) return 'payrollSetup'
  if (path === '/admin/finance' && params.get('section') === 'employers' && only('section', 'entityId', 'employer')
    && (!params.has('employer') || params.get('employer') === 'new' || financeId(params.get('employer')))) return 'payrollSetup'
  if (((path === '/admin/finance' && params.get('section') === 'issuer' && only('section', 'entityId', 'tab', 'proposal'))
    || (path === '/finance/live/issuer' && only('entityId', 'tab', 'proposal')))
    && ['identity', 'tax', 'appearance', 'series'].includes(params.get('tab') ?? 'identity')
    && (!params.has('proposal') || financeId(params.get('proposal')))) return 'issuer'
  const staff = '/finance/live/payroll'
  if (path === staff && only('entityId', 'tab') && ['attention', 'runs'].includes(params.get('tab') ?? 'runs')) return 'payroll'
  const runs = staff + '/runs/'
  if (path === runs + 'new' && (only('entityId') || (only('entityId', 'from', 'person')
    && financeId(params.get('from')) && financeId(params.get('person'))))) return 'payroll'
  if (path?.startsWith(staff + '/payslips/') && financeId(path.slice((staff + '/payslips/').length))
    && only('entityId')) return 'payroll'
  if (path?.startsWith(runs)) {
    const parts = path.slice(runs.length).split('/')
    if (!financeId(parts[0] ?? '')) return null
    if (parts.length === 1 && only('entityId', 'tab')
      && ['people', 'changes', 'totals', 'payments', 'history'].includes(params.get('tab') ?? 'people')) return 'payroll'
    if (parts.length === 2 && parts[1] === 'correct' && only('entityId')) return 'payroll'
    if (parts.length === 3 && parts[1] === 'people' && financeId(parts[2] ?? '') && only('entityId')) return 'payroll'
    if (parts.length === 2 && parts[1] === 'import' && only('entityId', 'import', 'kind')
      && (!params.has('kind') || params.get('kind') === 'hours')
      && (!params.has('import') || financeId(params.get('import')))) return 'payroll'
  }
  const peopleRoot = staff + '/people'
  if (path === peopleRoot + '/import' && ((only('entityId', 'view') && (params.get('view') ?? 'history') === 'history')
    || (only('entityId', 'import') && financeId(params.get('import'))))) return 'payroll'
  if ((path === peopleRoot || path === peopleRoot + '/new') && only('entityId')) return 'payroll'
  if (path?.startsWith(peopleRoot + '/') && financeId(path.slice(peopleRoot.length + 1))
    && only('entityId', 'tab', 'change', 'reviewTerm')) {
    const contract = (params.get('tab') ?? 'contract') === 'contract'
    if (contract && !params.has('change') && (!params.has('reviewTerm') || financeId(params.get('reviewTerm')))) return 'payroll'
    if (contract && !params.has('reviewTerm') && ['dated', 'terms'].includes(params.get('change') ?? '')) return 'payroll'
    if (params.get('tab') === 'tax' && only('entityId', 'tab')) return 'payroll'
  }
  const ownTime = path === '/finance/live/me' && params.get('tab') === 'time'
  if (ownTime || path === '/finance/live/payroll/time') {
    if (ownTime ? !only('tab', 'period', 'person', 'entityId') : !only('period', 'person', 'department', 'entityId')) {
      return null
    }
    return ['period', 'person', 'department'].every(key => !params.has(key) || financeId(params.get(key))) ? 'time' : null
  }
  const validPage = validFinancePage(params.get('page'))
  if (path === '/finance/live/cash/operations' && only('key', 'entityId')
    && (!params.has('key') || financeId(params.get('key')))) return 'cashLookup'
  const [owner, edit, ...trailing] = path?.split('/edit/') ?? []
  if (owner && edit && !trailing.length && validPage && cashList(owner, params, only)) {
    const allowed = owner.endsWith('/accounts') ? ['account'] : owner.endsWith('/suppliers') ? ['supplier']
      : owner.endsWith('/transactions') ? ['entry', 'transfer']
      : owner.includes('/accounts/') ? ['entry', 'transfer', 'renameAccount', 'archiveAccount', 'reactivateAccount'] : []
    if (allowed.includes(edit)) return 'cashEdit'
  }
  if (path && validPage && cashList(path, params, only)) return 'cash'
  if (path === '/finance/live/me' && params.get('tab') === 'details' && only('tab', 'entityId')) return 'ownDetails'
  if (path === '/finance/live/me' && params.get('tab') === 'payslips' && only('tab', 'entityId')) return 'ownPayslips'
  if (path?.startsWith('/finance/live/me/payslips/') && only('entityId')
    && financeId(path.slice('/finance/live/me/payslips/'.length))) return 'ownPayslips'
  if (path === '/finance/live/me' && only('page', 'tab', 'entityId') && validPage
    && (!params.has('tab') || params.get('tab') === 'receipts')) return 'receipts'
  if (path === '/finance/live/cash/receipts' && params.get('tab') === 'review' && validPage
    && only('tab', 'page', 'submission', 'entityId')
    && (!params.has('submission') || financeId(params.get('submission')))) return 'expenseReview'
  if (path?.startsWith('/finance/live/me/receipts/')) {
    const id = path.slice('/finance/live/me/receipts/'.length)
    if (id === 'new' && only('draft', 'entityId') && (!params.has('draft') || financeId(params.get('draft')))) return 'receipts'
    if (financeId(id) && only('entityId')) return 'receipts'
  }
  return null
}

function validClientFilter(text: string) {
  try {
    const client = JSON.parse(text) as Record<string, unknown>
    const valid = (value: unknown) => typeof value === 'string' && value.length >= 1 && value.length <= 200
      && value !== '.' && value !== '..' && !/[\u0000-\u001f\u007f-\u009f]/.test(value)
    return client && Object.keys(client).length === 6 && client.provider === 'deepcrm'
      && ['teamId', 'organizationId', 'authorityBindingId'].every(key =>
        typeof client[key] === 'string' && financeId(client[key]))
      && valid(client.nativeObjectId) && valid(client.nativeRecordId)
  } catch { return false }
}

function documentBounds(through: string | null, known: string | null, effective: string | null) {
  if (through !== null && (!/^(?:0|[1-9][0-9]{0,18})$/.test(through)
    || (through.length === 19 && through > '9223372036854775807'))) return false
  for (const value of [known, effective]) {
    if (value !== null && (!/^(?!0000)\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)
      || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value)) return false
  }
  return true
}

function settlementAddress(path: string, params: URLSearchParams, only: (...keys: string[]) => boolean) {
  const root = '/finance/live/settlements'
  if (path.startsWith(root + '/')) return only('entityId') && financeId(path.slice(root.length + 1))
  const filters = ['proposal', 'applicationProposal']
  if (path !== root || !only('entityId', 'client', ...filters, 'settlementTrail', 'settlementThrough',
    'settlementKnown', 'settlementEffective') || filters.some(key => params.has(key) && !financeId(params.get(key)))
    || (params.has('client') && !validClientFilter(params.get('client') ?? ''))) return false
  const through = params.get('settlementThrough')
  const known = params.get('settlementKnown')
  const effective = params.get('settlementEffective')
  const saved = through !== null && known !== null && effective !== null
  if (!saved && (through !== null || known !== null || effective !== null)) return false
  if (!documentBounds(through, known, effective)) return false
  try {
    const trail: unknown = JSON.parse(params.get('settlementTrail') ?? '[]')
    return Array.isArray(trail) && (saved || trail.length === 0) && trail.length <= 256
      && trail.every(item => typeof item === 'string' && item.length > 0 && item.length <= 4096)
  } catch { return false }
}

function issuedAddress(path: string, params: URLSearchParams, only: (...keys: string[]) => boolean) {
  const match = /^\/finance\/live\/(invoices|credits)(?:\/([^/]+))?$/.exec(path)
  if (!match) return false
  const invoice = match[1] === 'invoices'
  const common = ['entityId', 'knownThrough', 'effectiveThrough', 'throughSequence']
  if (!documentBounds(params.get('throughSequence'), params.get('knownThrough'), params.get('effectiveThrough'))) return false
  if (match[2]) {
    const proposals = invoice ? ['proposal', 'debtProposal'] : ['debtProposal']
    return financeId(match[2]) && only(...common, ...proposals)
      && proposals.every(key => !params.has(key) || financeId(params.get(key)))
  }
  const allowed = [...common, 'cursor', 'client', 'limit', 'page', ...(invoice ? ['tab'] : [])]
  for (const key of params.keys()) {
    if (key !== 'trail' && (!allowed.includes(key) || params.getAll(key).length !== 1)) return false
  }
  return (!params.has('client') || validClientFilter(params.get('client') ?? ''))
    && /^(?:10|25|50|100)$/.test(params.get('limit') ?? '25')
    && (params.get('tab') ?? 'issued') === 'issued' && documentCursor(params)
}

function documentCursor(params: URLSearchParams) {
  const trail = params.getAll('trail')
  const page = params.get('page') ?? '0'
  const cursor = params.get('cursor')
  const valid = (value: string) => /^[a-zA-Z0-9_-]{1,4096}$/.test(value)
  return page === '0' ? cursor === null && !trail.length
    : /^[1-9][0-9]{0,4}$/.test(page) && Number(page) <= 10000 && cursor !== null && valid(cursor)
      && trail.length === Number(page) - 1 && trail.every(valid)
}

function preparationAddress(path: string, params: URLSearchParams, only: (...keys: string[]) => boolean) {
  const tab = path === '/finance/live/invoices' && params.get('tab') === 'prepared'
  const match = /^\/finance\/live\/(invoices|credits)\/preparations(?:\/([^/]+))?$/.exec(path)
  if (!tab && !match) return false
  if (match?.[2]) {
    const keys = ['proposal', 'mailProposal', 'evidenceProposal']
    return financeId(match[2]) && only('entityId', ...keys)
      && keys.every(key => !params.has(key) || financeId(params.get(key)))
  }
  const origin = match?.[1] === 'credits' ? 'originalInvoiceId' : 'draftId'
  const keys = ['page', 'cursor', 'entityId', origin, ...(tab ? ['tab'] : [])]
  for (const key of params.keys()) {
    if (key !== 'trail' && (!keys.includes(key) || params.getAll(key).length !== 1)) return false
  }
  return (!params.has(origin) || financeId(params.get(origin))) && documentCursor(params)
}

function draftAddress(path: string, params: URLSearchParams, only: (...keys: string[]) => boolean) {
  if (path.startsWith('/finance/live/drafts/')) {
    return financeId(path.slice('/finance/live/drafts/'.length)) && only('entityId', 'tab', 'proposal')
      && (!params.has('proposal') || financeId(params.get('proposal')))
      && ['parties', 'document', 'lines', 'files'].includes(params.get('tab') ?? 'parties')
  }
  const tab = path === '/finance/live/invoices' && params.get('tab') === 'drafts'
  if (path !== '/finance/live/drafts' && !tab) return false
  const filter = ['authorityBindingId', 'nativeObjectId', 'nativeRecordId']
  if (!only('limit', 'afterId', 'trail', 'entityId', ...(tab ? ['tab'] : filter))) return false
  if (filter.some(key => params.has(key)) && (!financeId(params.get('authorityBindingId'))
    || !filter.slice(1).every(key => validCustomerId(params.get(key) ?? '')))) return false
  const trail = params.get('trail')?.split(',')
  return (!params.has('afterId') || financeId(params.get('afterId')))
    && (!trail || (trail.every(financeId) && trail.at(-1) === params.get('afterId')))
    && /^(?:[1-9]\d?|100)$/.test(params.get('limit') ?? '25')
}

function validCustomerId(id: string) {
  return id.length > 0 && id.length <= 200 && id !== '.' && id !== '..' && !/[\u0000-\u001f\u007f-\u009f]/.test(id)
}

function customerAddress(path: string) {
  const parts = path.split('/')
  if (parts.length !== 9 || parts[4] !== 'deepcrm' || !financeId(parts[5] ?? null) || !financeId(parts[6] ?? null)) return false
  try {
    return parts.slice(7).every(segment => validCustomerId(decodeURIComponent(segment)))
  } catch { return false }
}

function bankAddress(path: string, params: URLSearchParams, only: (...keys: string[]) => boolean) {
  const match = /^\/finance\/live\/cash\/reconciliation(?:\/([^/]+))?$/.exec(path)
  const tab = params.get('tab') ?? 'unmatched'
  if (!match || !['unmatched', 'matched', 'statements'].includes(tab) || !validFinancePage(params.get('page'))
    || (params.get('search') ?? '').length > 160) return false
  if (!['proposal', 'account', 'statement'].every(key => !params.has(key) || financeId(params.get(key)))) return false
  const common = ['tab', 'account', 'entityId']
  if (match[1] === 'import') return only(...common)
  if (match[1]) return financeId(match[1]) && only(...common, 'proposal')
  return only(...common, 'page', 'search', 'proposal', ...(tab !== 'statements' ? ['statement'] : []))
}

function cashPlanAddress(path: string, params: URLSearchParams, only: (...keys: string[]) => boolean) {
  const match = /^\/finance\/live\/cash\/(templates|schedules)(?:\/([^/]+?))?(?:\/edit\/([^/]+))?$/.exec(path)
  if (!match || !validFinancePage(params.get('page')) || (params.get('search') ?? '').length > 160) return false
  const [, area, id, edit] = match
  const template = area === 'templates'
  if (id != null && !financeId(id)) return false
  if (!only('page', 'search', 'entityId', ...(template ? [] : ['account', 'proposal']))) return false
  if (params.has('proposal') && (!id || !financeId(params.get('proposal')))) return false
  if (params.has('account') && !financeId(params.get('account'))) return false
  if (!edit) return true
  if (!id) return edit === (template ? 'createTemplate' : 'schedule')
  return (template ? ['editTemplate', 'archiveTemplate', 'use'] : ['editSchedule', 'postScheduled', 'stopSchedule',
    'pauseSchedule', 'resumeSchedule', 'skipSchedule']).includes(edit)
}

function cashList(path: string, params: URLSearchParams, only: (...names: string[]) => boolean) {
  const match = /^\/finance\/live\/cash\/(accounts|transactions|receipts|suppliers)(?:\/([^/]+))?$/.exec(path)
  if (!match || (match[2] && (match[1] !== 'accounts' || !financeId(match[2])))) return false
  const allowed = ['page', 'search', 'since', 'until', 'entityId']
  if (match[1] === 'transactions') allowed.push('categoryId', 'tagId', 'schedule')
  if (match[1] === 'receipts') allowed.push('status')
  return only(...allowed) && (params.get('search') ?? '').length <= 160
    && (!params.has('status') || ['posted', 'unposted', 'voided', 'all'].includes(params.get('status') ?? ''))
    && ['categoryId', 'tagId', 'schedule'].every(k => !params.has(k) || financeId(params.get(k)))
    && ['since', 'until'].every(k => !params.has(k) || /^\d{4}-\d{2}-\d{2}$/.test(params.get(k) ?? ''))
}

const financeCurrencies = ['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD', 'PLN', 'HUF', 'RON', 'DKK', 'SEK', 'BGN']

function reportAddress(params: URLSearchParams, only: (...keys: string[]) => boolean) {
  const cash = (params.get('view') ?? 'cash') === 'cash'
  const common = ['entityId', 'view', cash ? 'since' : 'from', 'until']
  if (!orderedDays(params, cash ? 'since' : 'from')) return false
  if (cash) {
    return only(...common, 'currency', 'sourceCurrency', 'page', 'flow')
      && ['currency', 'sourceCurrency'].every(key => !params.has(key) || financeCurrencies.includes(params.get(key) ?? ''))
      && ['receipts', 'payments', 'transfers'].includes(params.get('flow') ?? 'receipts')
      && validFinancePage(params.get('page'))
  }
  if (params.get('view') !== 'accounting'
    || !only(...common, 'bookId', 'throughSequence', 'account', 'mode', 'statement', 'activityPage')
    || !['trial_balance', 'profit_and_loss', 'balance_sheet', 'earnings'].includes(params.get('statement') ?? 'trial_balance')
    || params.has('bookId') !== params.has('throughSequence')) return false
  if (params.has('bookId') && (!financeId(params.get('bookId'))
    || !/^[1-9]\d{0,17}$/.test(params.get('throughSequence') ?? ''))) return false
  if (!params.has('account')) return !params.has('mode') && !params.has('activityPage')
  return financeId(params.get('account')) && params.has('bookId') && validFinancePage(params.get('activityPage'))
    && ['closing', 'period', 'prior'].includes(params.get('mode') ?? '')
}

function validFinancePage(page: string | null) {
  return page === null || (/^[1-9]\d{0,6}$/.test(page) && Number(page) <= 1_000_000)
}

function orderedDays(params: URLSearchParams, start: string) {
  for (const key of [start, 'until']) {
    const date = params.get(key)
    if (date != null && (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))
      || new Date(date).toISOString().slice(0, 10) !== date)) return false
  }
  return (params.get(start) ?? '') <= (params.get('until') ?? '9999-12-31')
}

const ledgerRoot = '/finance/live/general-ledger'
const sourceKinds = ['cash_entry', 'native_document', 'native_settlement', 'native_refund', 'payable_bill', 'payable_adjustment']

function ledgerAddress(path: string, params: URLSearchParams, only: (...keys: string[]) => boolean) {
  if (path === '/admin/finance') return only('section', 'add', 'entityId') && params.get('section') === 'ledger'
    && (!params.has('add') || params.get('add') === 'account')
  if (path !== ledgerRoot && !path.startsWith(ledgerRoot + '/')) return false
  const area = path.slice(ledgerRoot.length)
  const hasId = (key: string) => !params.has(key) || financeId(params.get(key))
  if (!area) return only('proposal', 'entityId') && hasId('proposal')
  if (['/accounts', '/accounts/new', '/close', '/journals/new'].includes(area)) return only('entityId')
  const dates = ['from', 'until']
  if (!orderedDays(params, 'from')) return false
  for (const key of ['throughSequence', 'before']) {
    if (params.has(key) && !/^[1-9]\d{0,17}$/.test(params.get(key) ?? '')) return false
  }
  const common = [...dates, 'throughSequence', 'entityId']
  if (area === '/sources') return only(...common, 'kind', 'after', 'selected')
    && sourceKinds.includes(params.get('kind') ?? 'cash_entry') && hasId('after') && hasId('selected')
  return (area === '/history' || (area.startsWith('/journals/') && financeId(area.slice('/journals/'.length))))
    && only(...common, 'before', 'accountId') && hasId('accountId')
}

const financeId = (value: string | null) =>
  value !== null && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value)
