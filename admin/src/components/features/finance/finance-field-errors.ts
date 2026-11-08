import { financeField, type FinanceSession } from './finance-records'
import { scheduleEditor, scheduleFields, scheduleFromEditor, scheduleValidation } from './schedule-model'
import { settingsError } from './settings-runtime'
import type { FinanceFieldIssue } from './mock-types'
import { ledgerMappingFields } from './ledger-imports'

/** Project existing rejected-submit results onto their controls; validation stays with each record domain. */
export const sharedFinanceFieldErrors = (screen: string,
  session: FinanceSession): Record<string, string | FinanceFieldIssue> => {
  const errors: Record<string, string | FinanceFieldIssue> = {}
  const settings = settingsError(session, screen)
  if (settings && scheduleFields[screen]) {
    const editor = scheduleEditor(session, screen)
    const issue = scheduleValidation(scheduleFromEditor(editor, session.records.settings.schedules[editor.recordId]))
    let firstWeekday = true
    for (const [id, key] of Object.entries(scheduleFields[screen]!)) {
      if (issue?.fields.includes(key as keyof ReturnType<typeof scheduleFromEditor>)) errors[id] = `validation.${issue.key}`
      if (issue?.fields.includes('weekdays') && ['monday', 'wednesday'].includes(key)) {
        errors[id] = { key: 'validation.scheduleWeekdays', group: 'finance-schedule-weekdays', render: firstWeekday }
        firstWeekday = false
      }
    }
  }
  const ledger = session.records.ledger.error
  if (ledger?.screen !== screen) return errors
  const mapping = ledgerMappingFields(session)
  const fields: Record<string, Partial<Record<typeof ledger.key, string[]>>> = {
    transaction_new: { required: ['input_618'], amount: ['input_621'], date: ['input_622'], account: ['select_619'] },
    transaction_edit: { amount: ['input_638'], date: ['input_639'], account: ['select_642'] },
    transfer_new: { date: ['input_684'], account: ['select_677', 'select_678'] },
    card_payment: { amount: ['input_2913'], date: ['input_2914'] },
    import_upload: { required: ['upload_1206'], account: ['select_1204'], mapping:
      /\.(csv|tsv|xlsx?|ods)$/i.test(financeField(session, screen, 'upload_1206')) ? ['select_1205'] : ['upload_1206'] },
    import_mapping: { mapping: Object.entries({
      select_1209: mapping.select_1209 !== 'Booking date', select_1210: mapping.select_1210 === 'YYYY-MM-DD',
      select_1213: mapping.select_1213 !== 'Full stop: 120.50', select_1215: mapping.select_1215 !== 'Description',
      select_1216: mapping.select_1216 !== 'Reference',
    }).filter(([, invalid]) => invalid).map(([id]) => id) },
    import_sheet: { mapping: financeField(session, screen, 'select_2250', '1') !== '1' ? ['select_2250'] : ['select_2249'] },
    import_errors: { date: ['input_1254'] }, import_template: { required: ['input_1222'] },
    reconcile: { date: ['input_829'], amount: ['input_830'] },
    reconcile_card: { date: ['input_1854'], amount: ['input_1855'], difference: ['input_1855'] },
    reconcile_eur: { date: ['input_1845'], amount: ['input_1846'], difference: ['input_1846'] },
    reconcile_reopen: { required: ['input_902'] },
    office_split: { split: ['input_654', 'input_657'] }, transaction_split: { split: ['input_654', 'input_657'] },
  }
  for (const id of fields[screen]?.[ledger.key] ?? []) errors[id] = `ledgerValidation.${ledger.key}`
  return errors
}
