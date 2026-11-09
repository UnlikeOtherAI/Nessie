// Small read-only reducer/projection probe: every product module is read from Git at revision.
import { registerHooks, stripTypeScriptTypes, createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { posix, join } from 'node:path';
const require = createRequire(import.meta.url);
const { read, pages, repo, revision, prefix } = require('./audit.cjs');
const loaded = {};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('financepin:')) return { url: specifier, shortCircuit: true };
    if (context.parentURL?.startsWith('financepin:') && specifier.startsWith('.')) {
      const path = posix.normalize(posix.join(posix.dirname(context.parentURL.slice(11)), specifier));
      return { url: `financepin:${path.endsWith('.ts') ? path : `${path}.ts`}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (!url.startsWith('financepin:')) return nextLoad(url, context);
    const path = url.slice(11);
    const source = read(path);
    loaded[path] = createHash('sha256').update(source).digest('hex');
    return { format: 'module', source: stripTypeScriptTypes(source, { mode: 'transform' }), shortCircuit: true };
  },
});
const load = name => import(`financepin:${prefix}${name}.ts`);
const { initialFinanceRecords } = await load('finance-records');
const { applyFinanceCommand, resolveFinanceDestination } = await load('finance-transition');
const { projectFinanceRecords } = await load('finance-record-presentation');
const { presentFinanceList, setFinanceSearch } = await load('finance-search');
const { financeRecordNodes, financeNodeText } = await load('finance-collections');
const { boundProps, visibleNode } = await load('mock-types');
const { financePresentation } = await load('mock-presentation');
const desktop = JSON.parse(read(`${prefix}data/desktop.json`));
const manifest = JSON.parse(read(`${prefix}data/manifest.json`));
const fresh = () => ({ state: { ...manifest.defaults }, fields: {}, savedFields: {},
  records: initialFinanceRecords(), epoch: 0, menuScreen: 'overview' });
const labels = { empty: 'No matches', clear: 'Clear search', count: n => `${n} matches` };
const projected = (id, session) => projectFinanceRecords(desktop[id], id, session);
const view = (id, session) => presentFinanceList(projected(id, session), id, session, desktop, labels);
const nodes = (screen, session) => {
  const result = [];
  const walk = items => items.forEach(node => {
    if (node.pane || !visibleNode(node, session.state)) return;
    result.push({ ...node, props: boundProps(node, session.state) }); walk(node.children || []);
  });
  walk(financePresentation(screen).content);
  return result;
};
const text = (id, session) => nodes(view(id, session).screen, session).map(n =>
  JSON.stringify({ id: n.id, text: n.props.text, value: n.props.value, rows: n.props.rows, items: n.props.items })).join('\n');
const field = (s, id, key, value) => setFinanceSearch(s, id, key, value);
const click = (s, id, key) => {
  const node = nodes(view(id, s).screen, s).find(n => n.id === key);
  if (!node) throw new Error(`No visible action ${id}/${key}`);
  return applyFinanceCommand(s, { screen: id, nodeId: key, actions: node.interaction || [] });
};
const rows = (id, s) => financeRecordNodes(view(id, s).screen, s.state)
  .map(n => ({ id: n.id, text: financeNodeText(n, s.state), route: n.interaction }));
const checks = [];
function result(id, expectation, pass, evidence) { checks.push({ id, expectation, pass, evidence }); }

let s = fresh();
let action = click(s, 'transaction_filters', 'button_600'); s = action.session;
result('C10-001-default-filter', 'Default min=max=120 GBP produces one OfficeLab row',
  view(action.destination, s).pagination.total === 1,
  { destination: action.destination, pagination: view(action.destination, s).pagination, rows: rows(action
    .destination, s) });
s = field(s, 'transaction_filters', 'select_591', 'Euro account');
s = field(s, 'transaction_filters', 'select_3314', 'EUR');
s = field(s, 'transaction_filters', 'input_3312', '29.00');
s = field(s, 'transaction_filters', 'input_3313', '29.00');
action = click(s, 'transaction_filters', 'button_600'); s = action.session;
result('C10-001-custom-filter', 'EUR 29 filter reflects Euro cloud rather than GBP 120',
  view(action.destination, s).pagination.total === 1 && !text(action.destination, s).includes('GBP · absolute amount £120.00'),
  { retained: s.fields, pagination: view(action.destination, s).pagination, summary: text(action.destination, s).split('\n').filter(l => l.includes('3315')) });

s = fresh(); s = field(s, 'transactions', 'input_559', 'missing-nothing');
result('search-basic', 'Canonical search returns zero results for unknown payee', view('transactions', s).pagination.total === 0,
  view('transactions', s).pagination);
action = click(s, 'transactions_no_matches', 'button_2274'); s = action.session;
result('C10-002-clear-authored-no-matches', 'Clear filters removes the active canonical search',
  s.state.finance_search_transactions === '', { query: s.state.finance_search_transactions, pagination: view('transactions', s).pagination });
s = fresh(); s = field(s, 'transactions_no_matches', 'input_2272', 'OfficeLab');
result('C10-002-no-match-input', 'Editable recovery search changes visible matches', rows('transactions_no_matches', s).length > 0,
  { field: s.fields, pagination: view('transactions_no_matches', s).pagination, renderedRows: rows('transactions_no_matches', s) });

s = fresh(); s = field(s, 'transaction_bulk', 'select_1936', 'Category');
s = field(s, 'transaction_bulk', 'select_1937', 'Other expenses');
action = click(s, 'transaction_bulk', 'button_1939'); s = action.session;
result('C10-003-bulk-review', 'Confirmation names chosen Other expenses', text(action.destination, s).includes('Other expenses'),
  text(action.destination, s).split('\n').filter(l => l.includes('1942') || l.includes('3260')));
action = click(s, 'transaction_bulk_confirm', 'button_1943'); s = action.session;
result('C10-003-bulk-commit', 'Updated Studio Power reads Other expenses after return', text('power_payment', s).includes('Other expenses'),
  { result: text(action.destination, s), reopened: text('power_payment', s), records: s.records });

s = fresh(); s = field(s, 'office_split', 'input_654', '200.00');
s = field(s, 'office_split', 'input_657', '200.00');
action = click(s, 'office_split', 'button_662'); s = action.session;
result('C10-004-invalid-split', 'Overallocated £400 split is refused for a £120 transaction', action.destination === 'office_split',
  { destination: action.destination, editorSummary: text('office_split', s).split('\n').filter(l => l.includes('661')), detail: text('transaction', s).split('\n').filter(l => l.includes('saved-office-split')) });
s = fresh(); action = click(s, 'office_split', 'button_662'); s = action.session;
result('02-006-default-readback', 'Default saved split has inspectable £100/£20 breakdown', text('transaction', s).includes('Saved category allocation: £100.00'),
  text('transaction', s).split('\n').filter(l => l.includes('saved-office-split')));
s = field(s, 'office_split', 'input_654', '999.00');
action = click(s, 'office_split', 'button_8598'); s = action.session;
result('C10-004-unsaved-readback', 'Backing out does not replace saved split with unsaved £999', !text('transaction', s).includes('£999.00'),
  text('transaction', s).split('\n').filter(l => l.includes('saved-office-split')));
s = fresh(); action = click(s, 'transaction_split', 'button_662'); s = action.session;
result('C10-004-harbour-identity', 'Saving Harbour split exposes Harbour allocation without marking OfficeLab split saved',
  text('harbour_transaction', s).includes('Saved category allocation') && !s.state.office_split_saved,
  { destination: action.destination, officeFlag: s.state.office_split_saved,
    harbour: text('harbour_transaction', s).split('\n').filter(l => l.includes('allocation')),
    office: text('transaction', s).split('\n').filter(l => l.includes('saved-office-split')) });

s = fresh(); action = click(s, 'transaction_delete', 'button_650'); s = action.session;
result('02-002-canonical-delete', 'OfficeLab is removed from canonical Transactions', !rows('transactions', s).some(r => r.text.includes('OL-1082')),
  { resolved: resolveFinanceDestination('transaction', s), officeRows: rows('transactions', s).filter(r => r.text.includes('OL-1082')) });
const stale = ['transactions_calendar_day','transactions_day','transactions_tag','transactions_tag_november'];
s.state.finance_day_group = '2'; s.state.finance_day = '2';
result('C10-005-deleted-aliases', 'Deleted OfficeLab cannot reopen through normal day/tag origins',
  stale.every(id => !rows(id, s).some(r => r.text.includes('OfficeLab'))),
  stale.map(id => ({ id, rows: rows(id, s).filter(r => r.text.includes('OfficeLab')),
    aliasDestination: resolveFinanceDestination(id.includes('tag') ? 'tag_studio_transaction' : 'calendar_transaction', s) })));
result('C10-005-harbour-evidence', 'Deleting OfficeLab retains unrelated Harbour receipt',
  resolveFinanceDestination('receipt_ready', s) === 'receipt_ready',
  { harbourReceiptDestination: resolveFinanceDestination('receipt_ready', s),
    harbourReceiptLinks: rows('harbour_transaction', s) });
s = fresh(); action = click(s, 'receipt_delete', 'button_393'); s = action.session;
result('C10-011-unrelated-receipt-delete', 'Deleting OfficeLab receipt does not retire Harbour HC-018',
  resolveFinanceDestination('receipt_ready', s) === 'receipt_ready',
  { deletedOffice: s.state.office_deleted, harbourReceiptDestination: resolveFinanceDestination('receipt_ready', s),
    harbourReceiptLinks: rows('harbour_transaction', s) });

s = fresh(); action = click(s, 'import_confirm_corrected', 'button_3247'); s = action.session;
s.state.finance_day_group = '3'; s.state.finance_day = '3';
result('02-003-canonical-import', 'Six imported entries appear in Transactions', view('transactions', s).pagination.total === 16,
  { records: Object.keys(s.records.movements), pagination: view('transactions', s).pagination });
result('C10-005-import-day', '3 Nov Main-account day includes imported Studio Cleaners', rows('transactions_calendar_day', s).some(r => r.text.includes('Studio Cleaners')),
  rows('transactions_calendar_day', s));

s = fresh(); action = click(s, 'eurotrain_conflict', 'button_3492'); s = action.session;
action = click(s, 'eurotrain_latest', 'button_3495'); s = action.session;
result('C10-006-eurotrain-latest', 'Continue reviewing retains accepted Client visit tag', text(action.destination, s).includes('Client visit'),
  { destination: action.destination, fields: s.fields, tagNodes: text(action.destination, s).split('\n').filter(l => l.includes('tag') || l.includes('Tags')) });

s = fresh(); action = applyFinanceCommand(s, { screen: 'invoice_payment', nodeId: 'finance-unlink-invoice-payment',
  actions: [{ type: 'navigation', targetRoute: 'invoice_payment' }] }); s = action.session;
result('C10-007-calendar-allocation', 'Calendar payment shows the same unallocated £450 cash entry',
  text('calendar_invoice_payment', s).includes('Unallocated'),
  { ordinary: text('invoice_payment', s), calendar: text('calendar_invoice_payment', s) });
s = fresh(); action = click(s, 'supplier_pay_new_confirm', 'button_3265'); s = action.session;
result('C10-007-supplier-aliases', 'Calendar/tag payment reads completed supplier balance like canonical payment',
  ['calendar_power_payment','tag_studio_power_payment'].every(id => !text(id, s).includes('£140.00 remains payable')),
  ['power_payment','calendar_power_payment','tag_studio_power_payment'].map(id => ({ id, facts: text(id, s).split('\n').filter(l => /2560|3944/.test(l)) })));
s = fresh(); action = click(s, 'exchange_rate_edit', 'button_1471'); s = action.session;
result('C10-009-rate-readback', 'EUR transaction reflects saved applicable dated rate', !text('eur_cloud_transaction', s).includes('rate is missing'),
  { rates: s.records.rates, detail: text('eur_cloud_transaction', s).split('\n').filter(l => l.includes('2329')) });
s = fresh(); action = click(s, 'import_confirm_corrected', 'button_3247'); s = action.session;
action = click(s, 'transactions', 'movement-import-cleaners'); s = action.session;
action = applyFinanceCommand(s, { screen: 'transaction', actions: [{ type: 'navigation', targetRoute: 'transaction_history' }] }); s = action.session;
result('C10-008-import-history', 'Studio Cleaners History does not claim OfficeLab.pdf / OL-1082',
  !text('transaction_history', s).includes('OfficeLab.pdf'),
  { movement: s.state.finance_movement, history: text('transaction_history', s).split('\n').filter(l => l.includes('671')) });
s = fresh(); s = field(s, 'transaction_edit', 'input_638', '75.00');
s = field(s, 'transaction_edit', 'select_641', 'Travel');
s = field(s, 'transaction_edit', 'select_642', 'Company card · GBP');
action = click(s, 'transaction_edit', 'button_645'); s = action.session;
result('C10-010-edit-readback', 'Saved OfficeLab amount/category/account read back in detail',
  text('transaction', s).includes('−£75.00') && text('transaction', s).includes('Travel'),
  { savedFields: s.savedFields, detail: text('transaction', s).split('\n').filter(l => l.includes('604')) });

// Baseline finite journeys: all calendar days, scoped Back and travel tag binding.
s = fresh();
const dayChecks = [1,2,3,4].map(day => {
  const next = click(s, 'transaction_calendar', `button_${3634 + day}`).session;
  return { day, selected: next.state.finance_day, count: rows('transactions_calendar_day', next).length };
});
result('calendar-baseline', 'Authored day 1/2/3/empty groups contain 3/1/2/0 rows',
  dayChecks.map(d => d.count).join(',') === '3,1,2,0', dayChecks);
s.state.travel_tag = 'Client travel';
result('travel-tag-binding', 'Travel list and all three details retain selected tag',
  ['transactions_tag_travel','travel_train','travel_bus','travel_taxi'].every(id => text(id, s).includes('Client travel')),
  ['transactions_tag_travel','travel_train','travel_bus','travel_taxi'].map(id => ({ id, tag: text(id, s).includes('Client travel') })));

const coverage = pages.map(id => ({ id, nodes: nodes(view(id, fresh()).screen, fresh()).length,
  fields: nodes(projected(id, fresh()), fresh()).filter(n => ['input','select','checkbox','textarea'].includes(n.component))
    .map(n => ({ id: n.id, component: n.component, label: n.props.label })),
  actions: nodes(projected(id, fresh()), fresh()).filter(n => n.interaction?.length)
    .map(n => ({ id: n.id, actions: n.interaction })) }));
const output = { revision, sourceRepo: repo, environment: { platform: process.platform, node: process.version },
  method: 'Immutable modules transpiled in memory; no React/browser/upstream execution', loaded, coverage, checks,
  totals: { checks: checks.length, passed: checks.filter(c => c.pass).length, failed: checks.filter(c => !c.pass)
    .length } };
const directory = String.raw`D:\BuildArtifacts\nessie\finance-completeness-20261107\code-round-2\10-transaction-lists-calendar`;
mkdirSync(directory, { recursive: true });
writeFileSync(join(directory, 'probe-results.json'), JSON.stringify(output, null, 2));
console.log(JSON.stringify({ revision, totals: output.totals,
  checks: checks.map(c => ({ id: c.id, pass: c.pass })), output: join(directory, 'probe-results.json') }, null, 2));
process.exitCode = output.totals.failed ? 1 : 0;
