import assert from 'node:assert/strict'

export async function run({ initial, field, click, projected, node, check, body, text }) {
  const stats = (s, page = 'report_income') => body(projected(s, page))
    .filter(n => n.component === 'stat').map(n => [n.id, n.props.value])
  const runtimeValue = (s, page, id) => s.fields[`${page}:${id}`]
    ?? node(s, page, id).props.value ?? node(s, page, id).props.placeholder
  let result = click(initial(), 'exchange_rate_edit', 'button_1471')
  assert.equal(result.session.records.rates.length, 1)
  assert.equal(node(result.session, 'report_income', 'stat_1334').props.value, '£1,033.23')
  check('rate-default-fixed', { verdict: 'supported', destination: result.destination,
    stats: stats(result.session), rates: node(result.session, 'exchange_rates', 'table_1459').props.rows.slice(0, 2) })
  const image = node(result.session, 'report_income', 'chart_1337').props.src
  const svg = Buffer.from(image.split(',')[1], 'base64').toString('utf8')
  check('rate-chart-readback', { chartUnchanged: image === node(initial(), 'report_income', 'chart_1337').props.src,
    legend: [...svg.matchAll(/<text\b[^>]*>([^<]+)<\/text>/g)].map(match => match[1])
      .filter(value => value.includes('total')), stats: stats(result.session) })
  for (const value of ['0', '-1', 'abc', 'Infinity', '1e309']) {
    result = click(field(initial(), 'exchange_rate_edit', 'input_1468', value), 'exchange_rate_edit', 'button_1471')
    check('rate-validation-' + value, { destination: result.destination,
      saved: result.session.records.rates.length, stats: stats(result.session) })
  }
  result = click(field(initial(), 'exchange_rate_edit', 'input_1467', ''), 'exchange_rate_edit', 'button_1471')
  check('rate-empty-date', { destination: result.destination, rates: result.session.records.rates })
  result = click(field(initial(), 'exchange_rate_edit', 'input_1468', '0.90'), 'exchange_rate_edit', 'button_1472')
  check('rate-cancel-reopen', { saved: result.session.records.rates.length,
    reopened: runtimeValue(result.session, 'exchange_rate_edit', 'input_1468') })

  for (const [page, fieldId, saveId, rowId, archivePage, archiveId] of [
    ['category_edit', 'input_1495', 'button_1498', 'section_1480', 'category_archive', 'button_1504'],
    ['category_travel', 'input_3198', 'button_3201', 'section_1486', 'category_travel_archive', 'button_3205'],
    ['category_income', 'input_3206', 'button_3209', 'section_1492', 'category_income_archive', 'button_3213'],
  ]) {
    let s = click(initial(), 'categories', rowId).session
    s = click(field(s, page, fieldId, 'Reviewed name'), page, saveId).session
    check('seed-category-save-' + page, { records: s.records.categories,
      list: text(node(s, 'categories', rowId)), reopenedInput: runtimeValue(s, page, fieldId) })
    s = click(s, archivePage, archiveId).session
    check('seed-category-archive-' + page, { stillListed: Boolean(node(s, 'categories', rowId)),
      archivedFlag: s.state.office_category_archived ?? null,
      officeStillSelectable: node(s, 'receipt_review', 'select_294').props.options.includes('Office supplies'),
      repeatArchivePresent: Boolean(node(s, archivePage, archiveId)) })
  }
  result = click(initial(), 'category_new', 'button_3503')
  let s = result.session
  check('new-category-default-fixed', { verdict: 'supported', categories: s.records.categories,
    listRow: text(node(s, 'categories', 'local-category-1')),
    receiptOption: node(s, 'receipt_review', 'select_294').props.options.includes('Training') })
  s = click(s, 'category_new', 'button_3503').session
  check('new-category-repeat', { categories: s.records.categories })
  s = click(s, 'categories', 'local-category-1').session
  s = field(s, 'category_edit', 'input_1495', 'Alpha renamed')
  s = click(s, 'category_edit', 'button_1498').session
  s = click(s, 'categories', 'local-category-2').session
  const shown = runtimeValue(s, 'category_edit', 'input_1495')
  const actual = node(s, 'category_edit', 'input_1495').props.value
  s = click(s, 'category_edit', 'button_1498').session
  assert.equal(actual, 'Training')
  assert.equal(shown, 'Alpha renamed')
  assert.equal(s.records.categories[1].name, 'Alpha renamed')
  check('category-cross-record-draft', { selectedBeforeSave: 'category-2', projectedRecordName: actual,
    displayedName: shown, categoriesAfterSave: s.records.categories })
  s = click(s, 'category_edit', 'button_1499').session
  check('category-wrong-archive-review', { selected: s.state.selected_category,
    headings: body(projected(s, 'category_archive')).filter(n => n.component === 'heading').map(n => n.props.text),
    content: body(projected(s, 'category_archive')).filter(n => ['paragraph', 'select'].includes(n.component))
      .map(n => ({ id: n.id, text: n.props.text, options: n.props.options })) })
  let income = field(initial(), 'category_new', 'select_3501', 'Income')
  income = field(income, 'category_new', 'select_3502', 'Income')
  income = click(income, 'category_new', 'button_3503').session
  income = click(income, 'categories', 'local-category-1').session
  check('new-income-parent-readback', { projected: node(income, 'category_edit', 'select_1497').props })
  const emptyName = click(field(income, 'category_edit', 'input_1495', ''), 'category_edit', 'button_1498')
  check('category-empty-edit', { destination: emptyName.destination,
    categories: emptyName.session.records.categories })

  s = field(initial(), 'tags', 'input_1508', 'December')
  s = click(s, 'tags', 'button_1509').session
  check('new-tag-ignored', { savedMessage: text(node(s, 'tags_saved', 'alert_1525')),
    tagRows: body(projected(s, 'tags')).filter(n => n.component === 'section' && n.interaction?.length).map(text),
    recordsKeys: Object.keys(s.records), fields: s.fields })
  s = click(initial(), 'agent_tags', 'button_3568').session
  check('reviewed-tag-rename-supported', { verdict: 'supported', tag: s.state.travel_tag,
    boundRows: body(projected(s, 'transactions_tag_travel')).filter(n => n.stateBindings)
      .map(n => ({ id: n.id, stateBindings: n.stateBindings })),
    backDestination: click(s, 'tags_travel_saved', 'button_13084').destination,
    repeatedApplyPresent: Boolean(node(s, 'agent_tags', 'button_3568')) })
  s = field(initial(), 'reports', 'input_1301', '2030-01-01')
  s = field(s, 'reports', 'input_1302', '2029-12-31')
  s = field(s, 'reports', 'select_1304', 'EUR')
  result = click(s, 'reports', 'section_1311')
  check('report-filter-ignored', { destination: result.destination, retained: result.session.fields,
    stats: stats(result.session), descriptions: body(projected(result.session, 'report_income'))
      .filter(n => n.component === 'paragraph').map(n => n.props.text) })
  s = initial()
  for (const [id, value] of Object.entries({ input_2106: 'Income by supplier', input_2107: '2030-01-01',
    input_2108: '2029-01-01', select_2110: 'Transaction count', select_2111: 'Supplier', select_2112: 'None',
    select_2114: 'All accounts', select_2115: 'All categories', input_2116: 'no-matching-tag',
    select_2117: 'Pie', select_2118: 'Convert using dated rates' })) s = field(s, 'analysis_new', id, value)
  s = click(s, 'analysis_new', 'button_2119').session
  s = click(s, 'analysis_chart', 'button_2124').session
  check('analysis-inputs-ignored', { savedRow: text(node(s, 'analysis', 'section_1371')),
    table: node(s, 'analysis_chart', 'table_2123').props.rows,
    sourceRows: node(s, 'analysis_sources', 'table_2765').props.rows, fields: s.fields })
  s = initial()
  for (const [id, value] of Object.entries({ select_1441: 'CZK', select_1442: 'Europe/Prague', select_1443: 'April' })) {
    s = field(s, 'reporting_preferences', id, value)
  }
  s = click(s, 'reporting_preferences', 'button_1445').session
  check('preferences-unused', { retained: s.fields, savedFields: s.savedFields,
    reportCurrency: runtimeValue(s, 'reports', 'select_1304'), stats: stats(s) })
  s = click(initial(), 'connection_reconnect', 'button_1587').session
  s = click(s, 'connection_return', 'button_1591').session
  check('mailbox-reconnect-loop', { connectionRow: text(node(s, 'connections', 'section_1574')),
    state: Object.fromEntries(Object.entries(s.state).filter(([key]) => /connect|mailbox/.test(key))) })
  s = click(initial(), 'import_confirm', 'button_1273').session
  check('local-movements-not-in-report', { movements: Object.values(s.records.movements), stats: stats(s),
    activity: node(s, 'report_activity', 'table_2865').props.rows.slice(0, 2),
    balances: node(s, 'report_balances', 'table_1363').props.rows })
  s = click(s, 'report_categories', 'section_2756').session
  assert.equal(s.state.report_category_scope, true)
  assert.equal(body(projected(s, 'account')).filter(n => n.component === 'section'
    && n.interaction?.length && n.id.startsWith('movement-')).length, 5)
  check('category-drilldown-import-leak', { scope: s.state.report_category_scope,
    movementRows: body(projected(s, 'account')).filter(n => n.component === 'section'
      && n.interaction?.length && n.id.startsWith('movement-')).map(text) })
}
