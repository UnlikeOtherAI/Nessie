import { FinanceDraftContentSchema } from '@nessie/schemas'
import { refuseFinanceNativeCore as refuse } from '../finance-native-core/errors.js'

/** A credit displays the original quantity/price as historical particulars; its accepted reductions are separate. */
export function financeNativeCreditContent(original: Parameters<typeof FinanceDraftContentSchema.parse>[0],
  issueDate: string, lineIds: readonly string[]) {
  const content = FinanceDraftContentSchema.parse(original)
  const selected = new Set(lineIds)
  if (selected.size !== lineIds.length || lineIds.some(id => !content.lines.some(line => line.lineId === id)))
    return refuse('evidence_mismatch')
  return FinanceDraftContentSchema.parse({ ...content,
    issueDate: { value: issueDate, source: { kind: 'entered' } },
    lines: content.lines.filter(line => selected.has(line.lineId)) })
}
