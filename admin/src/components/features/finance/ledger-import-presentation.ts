import { appendFinanceContent, financeField, financeMoney, financeRecordRow, mapFinanceScreen,
  type FinanceSession } from './finance-records'
import { replaceFinanceRecords } from './finance-collections'
import { financeAccount, financeAccounts, financeMovement } from './ledger-model'
import { selectedLedgerImport, reviewedLedgerImport, ledgerImportDate, canUndoLedgerImportMovement } from './ledger-imports'
import { ledgerAccountOption } from './ledger-transactions'
import type { MockScreen } from './mock-types'
import { statementMovementTable } from './ledger-statement-presentation'

export const projectLedgerImports = (source: MockScreen, id: string, session: FinanceSession): MockScreen => {
  if (!id.startsWith('import')) return source
  let screen = source
  const batch = selectedLedgerImport(session)
  const review = batch ?? reviewedLedgerImport(session, ['import_corrected', 'import_confirm_corrected'].includes(id)
    ? 'button_3247' : id === 'import_duplicate_included' ? 'button_3254' : id.startsWith('import_eur') ? 'button_2258' : 'button_1273')
  const account = financeAccount(session, review.accountId)!
  const retained = batch?.movementIds.map(key => financeMovement(session, key)).filter(item => item !== undefined) ?? []
  const removable = retained.filter(item => batch && canUndoLedgerImportMovement(session, batch, item.id))
  const removed = batch?.removedIds.length ?? 0
  const summary = `${review.source} · ${account.name} · ${review.rows.length} reviewed rows`
  const heading = screen.content[0]?.children?.find(node => node.component === 'heading')?.id
  if (id === 'import_saved_mapping' && Object.keys(session.records.ledger.mappings).length) {
    screen = replaceFinanceRecords(screen, Object.entries(session.records.ledger.mappings).map(([key, mapping]) => ({
      ...financeRecordRow(`ledger-mapping-${key}`, mapping.name, Object.values(mapping.fields).join(' · '), '', 'import_mapping'),
      interaction: [{ type: 'set_state', stateKey: 'finance_mapping', value: key }, { type: 'navigation', targetRoute: 'import_mapping' }],
    })))
  }
  screen = mapFinanceScreen(screen, node => {
    if (node.id === 'select_1204') return { ...node, props: { ...node.props,
      options: financeAccounts(session).filter(item => ['main', 'eur'].includes(item.id) && !item.archived)
        .map(item => ledgerAccountOption(session, item.id)) } }
    if (node.id === 'button_3258' && financeField(session, id, 'select_1266')
      === 'Treat as a separate transaction after review') return null
    if (node.id === 'button_1267' && financeField(session, id, 'select_1266')
      === 'Treat as a separate transaction after review') return { ...node,
      props: { ...node.props, label: 'Review as a separate transaction' } }
    if (['paragraph_1228', 'paragraph_1271', 'paragraph_3479', 'paragraph_3482', 'paragraph_3253'].includes(node.id)) {
      return { ...node, props: { ...node.props,
        text: `${account.name} · ${account.currency} · ${review.rows.length} ready rows · ${review.exclusions.length} excluded rows` } }
    }
    if (['button_1273', 'button_3247', 'button_3484'].includes(node.id)) return { ...node,
      props: { ...node.props, label: `Import ${review.rows.length} transactions` } }
    if (['button_1248', 'button_3243', 'button_3481'].includes(node.id)) return { ...node,
      props: { ...node.props, label: `Review ${review.rows.length} ready rows` } }
    // The ready-row doorway belongs to its one table row, rather than a duplicate cleaner record.
    if (['section_2833', 'table_3242', 'table_3246', 'table_3252'].includes(node.id)) return null
    if (id === 'import_result' && node.id === heading && batch) return { ...node, props: { ...node.props,
      text: `${batch.movementIds.length} transactions imported` } }
    if (node.id === 'button_1278' && batch?.status !== 'review') return null
    if (node.id === 'table_1218') return { ...node, props: { ...node.props, rows: [{ c0: '02/11/2026',
      c1: '-120.00', c2: ledgerImportDate(session, '2026-11-02') || 'Date does not match the selected format' }] } }
    if (node.id === 'input_1253') return { ...node, props: { ...node.props, readOnly: true } }
    if (['table_3238', 'table_3239', 'table_3241', 'table_3245', 'table_3251', 'table_3480', 'table_3483'].includes(node.id)) {
      const table = statementMovementTable(node.id, review.rows, account)
      const ready = review.rows.find(item => item.reference === 'NOV-cleaners')
      if (node.id === 'table_3238' && ready && table.presentation?.kind === 'table') table.presentation.rowActions = {
        [ready.id]: { id: 'section_2833', actions: [{ type: 'navigation', targetRoute: 'import_confirm' }] },
      }
      return table
    }
    if (node.id === 'paragraph_3240') return { ...node, props: { ...node.props,
      text: `${summary} · corrected date: ${review.rows.find(item => item.id.endsWith('-unknown'))?.date ?? ''}` } }
    if (node.id === 'alert_1276') return { ...node, props: { ...node.props,
      text: batch ? `${batch.movementIds.length} transactions recorded in ${account.name}. ${summary}` : 'No completed import is selected.',
      variant: batch ? 'success' : 'warning' } }
    if (['paragraph_1281', 'paragraph_3248', 'paragraph_3256', 'paragraph_3485'].includes(node.id)) return { ...node,
      props: { ...node.props, text: `${summary} · ${retained.length} recorded entries retained` } }
    if (node.id === 'alert_1287') return { ...node, props: { ...node.props,
      text: `${removable.length} unchanged entries can be removed. ${retained.length - removable.length} protected or changed entries remain.` } }
    if (node.id === 'button_1294') return { ...node, props: { ...node.props,
      variant: 'danger', label: `Remove ${removable.length} unchanged entries` } }
    if (id === 'import_undo_result' && node.id === heading) return { ...node,
      props: { ...node.props, text: retained.length ? 'Import partly undone' : 'Import undone' } }
    if (node.id === 'paragraph_1297') return { ...node, props: { ...node.props,
      text: `${removed} entries removed. ${retained.length} entries retained. ${summary}` } }
    if (['section_1293', 'button_1298'].includes(node.id)) {
      const protectedEntry = retained.find(item => !removable.includes(item))
      if (!protectedEntry) return null
      const row = financeRecordRow('ledger-retained-import', protectedEntry.payee,
        `${protectedEntry.date} · ${protectedEntry.category}`, financeMoney(protectedEntry.amount, protectedEntry.currency),
        'transaction', protectedEntry.id)
      return row
    }
    if (node.id === 'paragraph_2257') return { ...node, props: { ...node.props,
      text: `${account.name} · ${account.currency} · ${review.rows.map(item => `${item.payee} ${item.date} ${financeMoney(item.amount, item.currency)}`).join(' · ')}` } }
    if (node.id === 'button_7430') return { ...node, props: { ...node.props, label: 'Choose Excel worksheet' } }
    return node
  })
  if (batch && ['import_result', 'import_result_corrected', 'import_duplicate_done', 'import_excluded_done', 'import_eur_done'].includes(id)) {
    screen = appendFinanceContent(screen, [statementMovementTable('ledger-import-entries', batch.rows, account),
      ...batch.exclusions.length ? [{ id: 'ledger-import-exclusions', component: 'table',
        presentation: { kind: 'table' as const, stack: true, rowKey: 'id' }, props: {
          columns: [{ key: 'c0', labelKey: 'statementPresentation.sourceRow' }, { key: 'c1', labelKey: 'statementPresentation.reason' }],
          rows: batch.exclusions.map((entry, index) => ({ id: `${batch.id}-excluded-${index}`, c0: entry.row, c1: entry.reason })),
        } }] : []])
    screen = mapFinanceScreen(screen, node => node.id === 'stack_7569' ? { ...node,
      children: [...node.children?.filter(child => child.id !== 'row_1280') ?? [],
        ...node.children?.filter(child => child.id === 'row_1280') ?? []] } : node)
  }
  return screen
}
