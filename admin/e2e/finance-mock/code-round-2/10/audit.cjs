/* Read-only, immutable-source Finance review. No workspace dependencies. */
const { execFileSync } = require('node:child_process');
const repo = String.raw`C:\Users\ondre\Projects\Nessie\.worktrees\finance-completeness-20261107`;
const revision = '2b95de5b0118f879d9f94ef9ac20a95d52c14790';
const prefix = 'admin/src/components/features/finance/';
function read(path) {
  return execFileSync('git', ['-C', repo, 'show', `${revision}:${path}`],
    { encoding: 'utf8', maxBuffer: 48 * 1024 * 1024 });
}
const pages = 'calendar_invoice_payment calendar_main_refund calendar_power_payment calendar_refund calendar_rent_transaction calendar_transaction eur_cloud_transaction eurotrain_conflict eurotrain_latest filtered_transaction harbour_history harbour_source harbour_transaction main_refund office_split power_payment refund rent_transaction tag_november_harbour_transaction tag_november_transaction tag_studio_power_payment tag_studio_transaction transaction transaction_bulk transaction_bulk_confirm transaction_bulk_done transaction_calendar transaction_filters transaction_history transactions transactions_calendar_day transactions_day transactions_empty transactions_filtered transactions_no_matches transactions_page_2 transactions_tag transactions_tag_november transactions_tag_travel travel_bus travel_taxi travel_train'.split(' ');
const [mode, path, start = '1', end = '10000'] = process.argv.slice(2);
if (mode === 'show') {
  const source = read(path.includes('/') ? path : prefix + path);
  source.split('\n').forEach((line, index) => {
    if (index + 1 >= Number(start) && index + 1 <= Number(end)) console.log(`${index + 1}: ${line}`);
  });
} else if (mode === 'pages') {
  const data = JSON.parse(read(prefix + 'data/desktop.json'));
  for (const id of path ? path.split(',') : pages) {
    console.log('\nPAGE', id);
    function visit(node) {
      if (node.pane) return;
      const props = node.component === 'image' ? { ...node.props, src: undefined,
        sourceLength: node.props?.src?.length } : node.props;
      if (node.interaction || !node.children || node.visibility) console.log(node.id, node.component,
        JSON.stringify(props), JSON.stringify(node.stateBindings || {}),
        JSON.stringify(node.visibility || {}), JSON.stringify(node.interaction || []));
      (node.children || []).forEach(visit);
    }
    data[id].content.forEach(visit);
  }
}
module.exports = { read, pages, repo, revision, prefix };
