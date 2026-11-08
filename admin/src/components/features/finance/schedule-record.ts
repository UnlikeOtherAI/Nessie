import { activeSettingsAccount, financeCategoryId, newFinanceCategory, settingsAccountId } from './configuration-references'
import { additionalLedgerMovement } from './ledger-record'
import { financeField, type FinanceCommand, type FinanceSession, type FinanceTransition } from './finance-records'
import { nextSettingsId, scheduleSeed, validFinanceAmount, validFinanceDate,
  withFinanceSettings, type ScheduleRecord, type SettingsEditor } from './settings-model'
import { scheduleDetailRoute, scheduleEditor, scheduleEditorRoute, scheduleFields, scheduleFromEditor,
  scheduleRouteId, scheduleValues, validateSchedule } from './schedule-model'
import { financeMovement, selectLedgerMovement } from './ledger-model'
import { commitLedgerTransfer } from './ledger-transfers'

const saves: Record<string, string[]> = { schedule_new: ['button_1172', 'button_4100'],
  software_schedule_edit: ['button_1172'], schedule_weekly: ['button_2152'],
  schedule_yearly: ['button_2167'], schedule_custom: ['button_2182'], schedule_invalid: ['button_2182'] }
export const selectedSchedule = (session: FinanceSession, screen: string): ScheduleRecord => {
  const settings = session.records.settings
  const id = ['software_schedule_edit', 'schedule_failed', 'software_schedule_fixed',
    'software_schedule_paused'].includes(screen)
    ? 'software' : settings.selectedScheduleId ?? scheduleRouteId(screen)
  return settings.schedules[id] ?? scheduleSeed(scheduleRouteId(screen))
}
const setSchedule = (session: FinanceSession, record: ScheduleRecord): FinanceSession => withFinanceSettings(session, {
  schedules: { ...session.records.settings.schedules, [record.id]: record }, selectedScheduleId: record.id,
})
const missedFields: Record<string, string> = { select_617: 'kind', input_618: 'payee', select_619: 'account',
  input_621: 'amount', input_622: 'date', select_624: 'category', input_625: 'reference', input_626: 'note',
  input_627: 'tags', select_678: 'destination', input_681: 'received' }
export const missedEntryEditor = (session: FinanceSession): SettingsEditor => {
  const record = selectedSchedule(session, 'software_missed_entry'), recordId = `${record.id}:2026-11-01`
  const existing = session.records.settings.occurrenceEditor
  if (existing?.recordId === recordId) return existing
  return { recordId, values: { kind: 'Expense', payee: record.id === 'rent' ? 'Studio rent' : 'Software supplier',
    account: record.accountId, amount: record.amount,
    date: '2026-11-01', category: record.categoryId, reference: '', note: '', tags: 'November',
    destination: 'main', received: '' } }
}
export const missedEntryFieldValues = (session: FinanceSession): Record<string, string> =>
  Object.fromEntries(Object.entries(missedFields).map(([id, key]) => [id, missedEntryEditor(session).values[key]!]))
/** Identify rejected occurrence controls using the same rule that admits the local movement. */
export const missedEntryIssues = (session: FinanceSession, editor: SettingsEditor): Record<string, string> => {
  const v = editor.values
  const from = activeSettingsAccount(session, v.account!), to = activeSettingsAccount(session, v.destination!)
  const category = newFinanceCategory(session, v.category!, v.kind === 'Income' ? 'Income' : 'Expense')
  return {
    ...!['Expense', 'Income', 'Transfer', 'Balance adjustment'].includes(v.kind!)
      ? { select_617: 'validation.settingsMovement' } : {},
    ...!validFinanceAmount(v.kind === 'Balance adjustment' ? v.amount!.replace(/^-/, '') : v.amount!,
      from?.currency ?? '') ? { input_621: 'ledgerValidation.amount' } : {},
    ...!from ? { select_619: 'validation.activeAccount' } : {},
    ...v.kind === 'Transfer' && (v.account === v.destination || !to)
      ? { select_678: v.account === v.destination ? 'validation.transferAccounts' : 'validation.activeAccount' } : {},
    ...v.kind === 'Transfer' && !validFinanceAmount(v.received!, to?.currency ?? '')
      ? { input_681: 'ledgerValidation.amount' } : {},
    ...!['Transfer', 'Balance adjustment'].includes(v.kind!) && !category
      ? { select_624: 'validation.settingsMovement' } : {},
    ...!validFinanceDate(v.date!) ? { input_622: 'ledgerValidation.date' } : {},
    ...!v.payee?.trim() ? { input_618: 'ledgerValidation.required' } : {},
  }
}
export const scheduleFieldChange = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  if (missedFields[id] === 'account' || missedFields[id] === 'destination'
    || scheduleFields[screen]?.[id] === 'account') value = settingsAccountId(session, value)
  if (screen === 'software_missed_entry' && missedFields[id]) {
    if (missedFields[id] === 'category') value = financeCategoryId(session, value)
    const editor = missedEntryEditor(session)
    return withFinanceSettings(session, { occurrenceEditor: { ...editor,
      values: { ...editor.values, [missedFields[id]!]: value } } })
  }
  if (scheduleFields[screen]?.[id] === 'category') value = financeCategoryId(session, value)
  const key = scheduleFields[screen]?.[id]
  if (!key) return undefined
  const editor = scheduleEditor(session, screen)
  const values = { ...editor.values, [key]: value }
  if (key === 'kind' && value === 'Custom interval') { values.interval = '14'; values.unit = 'Days' }
  if (key === 'kind' && value === 'Yearly') values.missing = 'Use last day of February'
  return withFinanceSettings(session, { selectedScheduleId: editor.recordId,
    scheduleEditor: { ...editor, values, error: undefined } })
}
export const scheduleFieldDestination = (screen: string, id: string, value: string): string | undefined =>
  scheduleFields[screen]?.[id] === 'kind' ? scheduleEditorRoute(value as ScheduleRecord['kind']) : undefined

export const reduceScheduleRecord = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  let settings = session.records.settings
  if (screen.startsWith('schedules') && nodeId === 'button_2298') session = {
    ...session, state: { ...session.state, finance_search_schedules: '' },
  }
  if (destination === 'transactions' && !['button_1157', 'button_4068', 'finance-generated-entries'].includes(nodeId)
    && !(session.records.ledger.taskOrigin?.kind === 'schedule'
      && session.records.ledger.taskOrigin.returnRoute === 'transactions')
    || nodeId === 'finance-generated-close') session = withFinanceSettings(session, { generatedScheduleId: undefined })
  if (nodeId.startsWith('finance-schedule-open-')) {
    const id = nodeId.slice('finance-schedule-open-'.length)
    const record = settings.schedules[id]
    if (record) { session = withFinanceSettings(session, { selectedScheduleId: id, scheduleEditor: undefined })
      destination = scheduleDetailRoute(record) }
  }
  if (['schedules', 'schedules_empty', 'schedules_page_2'].includes(screen) && destination === 'schedule_new') {
    const id = nextSettingsId('schedule', Object.keys(settings.schedules))
    const record = { ...scheduleSeed(id), name: '', amount: '' }
    session = withFinanceSettings(session, { selectedScheduleId: id,
      scheduleEditor: { recordId: id, values: scheduleValues(record) } })
  }
  settings = session.records.settings
  const record = selectedSchedule(session, screen)
  if (destination === 'software_missed_entry'
    && !['templates', 'template_edit', 'template_income', 'template_transfer'].includes(screen)) {
    session = withFinanceSettings(session, { selectedScheduleId: record.id })
  }
  if (['schedule', 'schedule_failed', 'software_schedule_fixed', 'schedule_paused', 'schedule_resume',
    'software_schedule_paused', 'schedule_weekly_saved', 'schedule_yearly_saved',
      'schedule_custom_saved'].includes(screen)) {
    if (['button_1156', 'button_4067', 'button_1186', 'finance-schedule-pause'].includes(nodeId)) {
      session = setSchedule(session, { ...record, status: 'paused' })
      destination = scheduleDetailRoute({ ...record, status: 'paused' })
    }
    if (destination && scheduleFields[destination]) {
      session = withFinanceSettings(session, { selectedScheduleId: record.id,
        scheduleEditor: { recordId: record.id, values: scheduleValues(record) } })
      destination = scheduleEditorRoute(record.kind, record.id)
    }
    if (['button_1157', 'button_4068', 'finance-generated-entries'].includes(nodeId)) {
      session = withFinanceSettings(session, { selectedScheduleId: record.id, generatedScheduleId: record.id })
      destination = 'transactions'
    }
    if (screen === 'schedule_resume' && nodeId === 'button_1180') {
      const choice = financeField(session, screen, 'select_1179', 'Skip missed date; continue from 1 December')
      if (!record.missedDate) {
        session = setSchedule(session, { ...record, status: 'active' })
        destination = scheduleDetailRoute({ ...record, status: 'active' })
      } else if (choice === 'Review the missed entry before recording') destination = 'software_missed_entry'
      else { session = setSchedule(session, { ...record, status: 'active', occurrences: { ...record.occurrences,
        '2026-11-01': record.occurrences['2026-11-01'] ?? { disposition: 'skipped' } } })
        destination = scheduleDetailRoute({ ...record, status: 'active' }) }
    }
  }
  if (saves[screen]?.includes(nodeId)) {
    const editor = scheduleEditor(session, screen)
    const saved = scheduleFromEditor(editor, settings.schedules[editor.recordId])
    const category = newFinanceCategory(session, saved.categoryId, 'Expense')
    if (category) saved.categoryId = category.id
    const error = validateSchedule(saved, session)
    if (error) { session = withFinanceSettings(session, { scheduleEditor: { ...editor,
      error } }); destination = screen }
    else { session = setSchedule(session, saved)
      session = withFinanceSettings(session, { scheduleEditor: undefined }); destination = scheduleDetailRoute(saved) }
  } else if (scheduleFields[screen] && destination === 'schedules') {
    session = withFinanceSettings(session, { scheduleEditor: undefined })
  }
  if (screen === 'software_missed_entry' && nodeId === 'button_634') {
    const date = '2026-11-01', occurrence = record.occurrences[date]
    if (!occurrence) {
      const editor = missedEntryEditor(session)
      const field = (id: string, initial: string) => editor.values[missedFields[id]!] ?? initial
      const account = field('select_619', record.accountId)
      const kind = field('select_617', 'Expense'), amount = field('input_621', record.amount)
      const targetAccount = field('select_678', 'main'), received = field('input_681', '')
      const postedDate = field('input_622', date), payee = field('input_618',
        record.id === 'rent' ? 'Studio rent' : 'Software supplier')
      const category = newFinanceCategory(session, field('select_624', record.categoryId),
        kind === 'Income' ? 'Income' : 'Expense')
      const from = activeSettingsAccount(session, account)
      const to = activeSettingsAccount(session, targetAccount)
      if (Object.keys(missedEntryIssues(session, editor)).length) {
        session = withFinanceSettings(session, { occurrenceEditor: { ...editor,
          error: 'settingsMovement' } }); destination = screen
      } else {
        const transferId = kind === 'Transfer' ? `schedule-${record.id}-${date}` : undefined
        const movementId = transferId ? `${transferId}-out` : `schedule-${record.id}-${date}`
        let movementIds = [movementId]
        if (transferId) {
          session = commitLedgerTransfer(session, { id: transferId, fromId: from!.id, toId: to!.id,
            sent: amount, received: from!.currency === to!.currency ? amount : received,
            fee: '0.00', date: postedDate, movementIds: [], note: field('input_626', ''),
            tags: field('input_627', 'November'), reference: field('input_625', `Scheduled ${date}`) })
          movementIds = session.records.ledger.transfers[transferId]?.movementIds ?? []
        } else session = additionalLedgerMovement(session, {
          id: movementId, payee, accountId: from!.id, account: from!.name,
          amount: `${['Expense', 'Transfer'].includes(kind) ? '-' : ''}${amount}`, date: postedDate,
          currency: from!.currency, kind: kind === 'Transfer' ? 'transfer' : kind === 'Income' ? 'income'
            : kind === 'Balance adjustment' ? 'adjustment' : 'expense', note: field('input_626', ''),
          tags: field('input_627', 'November'),
          category: kind === 'Transfer' ? 'Transfer' : kind === 'Balance adjustment' ? 'Balance adjustment' : category!.name,
          categoryId: category?.id,
          reference: field('input_625', `Scheduled ${date}`) })

        session = setSchedule(session, { ...record, status: record.status === 'paused' ? 'active' : record.status,
          occurrences: { ...record.occurrences,
            [date]: { disposition: 'recorded', movementId, movementIds, transferId } } })
        session = withFinanceSettings(session, { occurrenceEditor: undefined }); destination = 'software_missed_saved'
      }
    } else destination = occurrence.disposition === 'recorded' ? 'software_missed_saved' : scheduleDetailRoute(record)
  }
  if (destination === 'transaction' && screen === 'software_missed_saved') {
    const id = command.actions.find(action => action.stateKey === 'finance_movement')?.value
      ?? record.occurrences['2026-11-01']?.movementId
    if (typeof id === 'string' && financeMovement(session, id)) session = selectLedgerMovement(session, id,
      { kind: 'schedule', id: record.id, returnRoute: 'software_missed_saved' })
    else destination = 'transactions'
  }
  // Retire obsolete ledger-owned schedule flags: typed records are the sole schedule authority.
  if (screen === 'software_missed_entry' && destination === 'schedule_failed') {
    session = withFinanceSettings(session, { occurrenceEditor: undefined }); destination = scheduleDetailRoute(record)
  }
  const state = { ...session.state }
  delete state.rent_paused
  delete state.software_fixed
  session = { ...session, state }
  return { session, destination }
}

export const scheduleDestination = (route: string, session: FinanceSession): string => {
  if (['schedule', 'schedule_failed', 'software_schedule_fixed', 'schedule_weekly_saved',
    'schedule_yearly_saved', 'schedule_custom_saved'].includes(route)) {
    return scheduleDetailRoute(selectedSchedule(session, route))
  }
  if (route === 'software_missed_entry') {
    const record = selectedSchedule(session, route), occurrence = record.occurrences['2026-11-01']
    if (occurrence) return occurrence.disposition === 'recorded' ? 'software_missed_saved' : scheduleDetailRoute(record)
  }
  return route
}
