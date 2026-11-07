import { appendFinanceContent, financeButton, financeField, financeMoney, financeParagraph, financeRecordRow,
  mapFinanceScreen, type FinanceSession } from './finance-records'
import type { MockScreen } from './mock-types'
import { financeRecordNodes, replaceFinanceRecords } from './finance-collections'
import { accountCurrency, selectFinanceSchedules } from './settings-model'
import { previewSchedule, scheduleDetailRoute, scheduleEditor, scheduleFields,
  scheduleFromEditor } from './schedule-model'
import { missedEntryEditor, selectedSchedule } from './schedule-record'

const endingFields: Record<string, { ends: string; count: string; date: string }> = {
  schedule_weekly: { ends: 'select_2148', count: 'input_2149', date: 'input_2150' },
  schedule_yearly: { ends: 'select_2163', count: 'input_2164', date: 'input_2165' },
  schedule_custom: { ends: 'select_2178', count: 'input_2179', date: 'input_2180' },
}

/** Conditional form controls follow the explicit recurrence enum, without discarding drafts. */
export const projectScheduleForm = (screen: MockScreen, id: string, session: FinanceSession): MockScreen => {
  const fields = endingFields[id]
  const editor = scheduleFields[id] ? scheduleEditor(session, id) : undefined
  const record = editor ? scheduleFromEditor(editor, session.records.settings.schedules[editor.recordId])
    : selectedSchedule(session, id)
  const ending = editor?.values.ending ?? (fields ? financeField(session, id, fields.ends, 'Never') : 'Never')
  const dates = previewSchedule(record).join(', ')
  let result = mapFinanceScreen(screen, node => {
    if (['button_2153', 'button_2168', 'button_2183'].includes(node.id)) return null
    if (fields && node.id === fields.count && ending !== 'After a number of entries') return null
    if (fields && node.id === fields.date && ending !== 'On a date') return null
    const key = scheduleFields[id]?.[node.id], value = key ? editor?.values[key] : undefined
    if (value !== undefined) {
      const options = node.props?.options as string[] | undefined
      return { ...node, props: { ...node.props, value,
        ...node.component === 'checkbox' ? { checked: value === 'true' } : {},
        ...options ? { options: [...new Set([...options, value])] } : {},
        ...key === 'amount' ? { label: `Amount · ${accountCurrency(record.account)}` } : {} } }
    }
    if (['paragraph_1171', 'paragraph_4099', 'paragraph_2151', 'paragraph_2166', 'paragraph_2181'].includes(node.id)) return { ...node,
      props: { ...node.props, text: `Next occurrences: ${dates || '—'}. ${record.timezone}.` } }
    if (['table_1154', 'table_4064', 'table_1925'].includes(node.id)) return { ...node, props: { ...node.props, rows: [
      { c0: 'Amount', c1: financeMoney(record.amount, accountCurrency(record.account)) },
      { c0: 'Account', c1: record.account }, { c0: 'Category', c1: record.category },
      { c0: 'Repeats', c1: `${record.kind} · ${record.timezone}` },
      ...record.status === 'paused' ? [{ c0: 'Next entry', c1: 'Paused' }]
        : previewSchedule(record).map((date, index) => ({ c0: index ? 'Following entry' : 'Next entry', c1: date })),
    ] } }
    if (id === 'software_missed_entry') {
      const defaults: Record<string, string> = { input_618: record.id === 'rent' ? 'Studio rent' : 'Software supplier',
        select_619: record.account.startsWith('Old ') ? 'Euro account · EUR' : record.account,
        input_621: record.amount, input_622: '2026-11-01', select_624: record.category }
      if (defaults[node.id] !== undefined) return { ...node, props: { ...node.props, value: defaults[node.id],
        ...node.id === 'input_621' ? { label: `Amount · ${accountCurrency(missedEntryEditor(session).values.account!)}` }
          : {}, ...node.component === 'select'
            ? { options: [...new Set([...node.props?.options as string[], defaults[node.id]!])] } : {} } }
      if (node.component === 'heading' && node.props?.level === 1) return { ...node, props: { ...node.props,
        text: `${record.name} · missed entry` } }
    }
    if (id === 'software_missed_saved' && node.component === 'heading' && node.props?.level === 1) {
      return { ...node, props: { ...node.props, text: `${record.name} · entry recorded` } }
    }
    if (id === 'software_missed_saved' && node.id === 'paragraph_2941') {
      const movement = session.records.movements[record.occurrences['2026-11-01']?.movementId ?? '']
      return { ...node, props: { ...node.props,
        text: movement ? `${movement.date} · ${movement.payee} · ${movement.account}`
        + ` · ${financeMoney(movement.amount, movement.currency)} · ${movement.category}` : '—' } }
    }
    if (id === 'software_missed_saved' && node.id === 'paragraph_2942') return { ...node, props: { ...node.props,
      text: 'This occurrence is recorded once. Reopening it shows the retained transaction.' } }
    if (id === 'schedule_resume' && node.id === 'paragraph_1178') return { ...node, props: { ...node.props,
      text: record.missedDate ? `${record.name} · ${record.missedDate} · `
        + `${record.occurrences[record.missedDate]?.disposition ?? 'Awaiting a decision'}` : 'No scheduled dates were missed.' } }
    if (id === 'schedule_resume' && node.id === 'select_1179' && !record.missedDate) return null
    if (!editor && ['schedule', 'schedule_paused', 'software_schedule_fixed', 'software_schedule_paused',
      'schedule_weekly_saved', 'schedule_yearly_saved', 'schedule_custom_saved'].includes(id)) {
      if (node.component === 'heading' && node.props?.level === 1) return { ...node, props: { ...node.props,
        text: record.name } }
      if (['paragraph_1925', 'paragraph_2156', 'paragraph_2171', 'paragraph_2186'].includes(node.id)) return { ...node,
        props: { ...node.props,
        text: `${financeMoney(record.amount, accountCurrency(record.account))} · ${record.account} · ${dates}` } }
    }
    return node
  })
  if (['schedules', 'schedules_page_2', 'schedules_no_matches'].includes(id)) {
    const rows = selectFinanceSchedules(session).map(item => financeRecordRow(`finance-schedule-open-${item.id}`, item.name,
      `${financeMoney(item.amount, accountCurrency(item.account))} · ${item.account} · ${item.kind}`,
      item.status === 'active' ? previewSchedule(item,
        1).join('') : item.status === 'paused' ? 'Paused' : 'Needs attention',
      scheduleDetailRoute(item)))
    result = financeRecordNodes(result, session.state).length ? replaceFinanceRecords(result, rows)
      : appendFinanceContent(result, rows)
    if (id === 'schedules_no_matches') result = mapFinanceScreen(result, node => node.id === 'paragraph_2297' ? null : node)
    if (id === 'schedules_no_matches') result = mapFinanceScreen(result, node => node.id === 'heading_10130'
      ? { ...node, props: { ...node.props, text: 'Scheduled entries' } } : node)
  }
  if (['transactions', 'transactions_page_2', 'transactions_no_matches'].includes(id)
    && session.records.settings.generatedScheduleId) {
    const generated = session.records.settings.schedules[session.records.settings.generatedScheduleId]
    const ids = Object.values(generated?.occurrences ?? {}).flatMap(item =>
      item.movementIds ?? (item.movementId ? [item.movementId] : []))
    result = replaceFinanceRecords(result, financeRecordNodes(result, session.state).filter(node => {
      const movement = node.interaction?.find(action => action.stateKey === 'finance_movement')?.value
      return typeof movement === 'string' && ids.includes(movement)
    }))
    result = appendFinanceContent(result, [financeParagraph('finance-generated-scope',
      `${generated?.name} · ${ids.length} recorded entries`),
      financeButton('finance-generated-close', 'Back to schedules', 'schedules')])
  }
  if (id === 'software_missed_saved') {
    const movement = record.occurrences['2026-11-01']?.movementId
    if (movement) result = appendFinanceContent(result, [{ ...financeButton('finance-occurrence-movement',
      'View transaction', 'transaction'),
      interaction: [{ type: 'set_state', stateKey: 'finance_movement', value: movement },
        { type: 'navigation', targetRoute: 'transaction' }] }])
  }
  if (['software_schedule_fixed', 'schedule_weekly_saved', 'schedule_yearly_saved', 'schedule_custom_saved'].includes(id)) {
    result = appendFinanceContent(result, [financeButton('finance-schedule-pause', 'Pause schedule',
      record.id === 'software' ? 'software_schedule_paused' : 'schedule_paused')])
  }
  if (id === 'software_missed_entry'
    && missedEntryEditor(session).values.kind === 'Transfer') result = appendFinanceContent(result, [
    { id: 'select_678', component: 'select', props: { label: 'To',
      options: ['Main account · GBP', 'Company card · GBP', 'Euro account · EUR'], value: 'Main account · GBP' } },
    { id: 'input_681', component: 'input', props: { label: 'Amount received', value: '', inputType: 'text' } },
  ])
  if (id === 'transaction') {
    const movement = session.records.movements[String(session.state.finance_movement)]
    if (movement?.note !== undefined) result = mapFinanceScreen(result, node => node.id !== 'table_604' ? node : {
      ...node, props: { ...node.props, rows: [...node.props?.rows as Record<string, string>[],
        { c0: 'Type', c1: movement.kind ?? '' }, { c0: 'Note', c1: movement.note ?? '' },
        { c0: 'Tags', c1: movement.tags?.join(', ') ?? '' }] },
    })
  }
  return result
}
