import type { DraftBuffer } from './model'
import { fieldText, inspectDraftContent } from './model'

export type DraftFieldIssue = { path: string; kind: keyof typeof draftValidationMessageIds }
export const draftValidationMessageIds = {
  quantity: 'drafts.validation.quantity', unitPrice: 'drafts.validation.unitPrice',
  discountPercent: 'drafts.validation.discountPercent', rate: 'drafts.validation.rate',
  tax: 'drafts.validation.tax', taxComponents: 'drafts.validation.taxComponents',
  description: 'drafts.validation.description', date: 'drafts.validation.date',
  countryCode: 'drafts.validation.countryCode', addressLines: 'drafts.validation.addressLines',
  email: 'drafts.validation.email', currency: 'drafts.validation.currency',
  terms: 'drafts.validation.terms', text: 'drafts.validation.text', document: 'drafts.validation.document',
} as const
/** Project canonical schema paths onto existing controls; never reinterpret or repair entered values. */
export const draftFieldIssues = (buffer: DraftBuffer): DraftFieldIssue[] => {
  const { issues } = inspectDraftContent(buffer)
  const result = new Map<string, DraftFieldIssue>()
  for (const issue of issues) {
    const keys = issue.path.filter(key => key !== 'value').map(String)
    let path = keys.join('.'); let kind: DraftFieldIssue['kind'] = 'text'
    if (keys[0] === 'lines') {
      const field = keys[2]
      if (field === 'tax') {
        if (keys[3] === 'components' && keys[4] !== undefined) {
          path = keys.slice(0, 2).join('.') + '.components.' + keys[4] + '.rate'; kind = 'rate'
        } else {
          path = keys.slice(0, 2).join('.') + '.mode'
          kind = keys[3] === 'components' ? 'taxComponents' : 'tax'
        }
      } else if (field === 'description' || field === 'quantity' || field === 'unitPrice' || field === 'discountPercent') {
        kind = field
      } else { path = ''; kind = 'document' }
    } else if (keys.includes('lines') && keys.includes('address')) {
      const at = keys.indexOf('lines'); const owner = keys.slice(0, at).join('.')
      const controls = ['line1', 'line2'].filter((field, index) =>
        (buffer.edits[owner + '.' + field] ?? fieldText(buffer, owner + '.lines.' + index)) !== '')
      const field = keys[at + 1] === undefined ? 'line1' : controls[Number(keys[at + 1])] ?? 'line1'
      path = owner + '.' + field; kind = keys[at + 1] === undefined ? 'addressLines' : 'text'
    } else if (keys.at(-1) === 'countryCode') kind = 'countryCode'
    else if (keys[0] === 'issueDate' || keys[0] === 'dueDate') kind = 'date'
    else if (keys[0] === 'currency') kind = 'currency'
    else if (keys[0] === 'terms') kind = 'terms'
    else if (keys.at(-1) === 'email') kind = 'email'
    else if (!keys.length) kind = 'document'
    result.set(path, { path, kind })
  }
  return [...result.values()]
}
export const draftFieldId = (scope: string, path: string) => scope + '-finance-draft-' + path.replaceAll('.', '-')
export const draftFieldTab = (path: string) => path.startsWith('lines.') ? 'lines' as const
  : ['billTo.', 'payer.', 'deliveryContact.', 'serviceLocation.'].some(owner => path.startsWith(owner))
    ? 'parties' as const : 'document' as const
