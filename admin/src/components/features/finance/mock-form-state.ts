export type MockFormState = { fields: Record<string, string>; savedFields: Record<string, string> }

// These are authored control identities, shared by desktop and phone layouts.
// Their local edit lifecycle supplements the prototype's curated navigation.
const effects: Record<string, { kind: 'save' | 'discard' | 'clear'; scope: string | string[] }> = {
  button_301: { kind: 'save', scope: 'receipt_review' },
  button_442: { kind: 'save', scope: 'receipt_review' },
  button_443: { kind: 'discard', scope: 'receipt_review' },
  button_645: { kind: 'save', scope: 'transaction_edit' },
  button_74: { kind: 'clear', scope: 'receipt_filters' },
  button_78: { kind: 'clear', scope: 'receipt_filters' },
  button_601: { kind: 'clear', scope: 'transaction_filters' },
  button_3323: { kind: 'clear', scope: 'transaction_filters' },
  button_2274: { kind: 'clear', scope: ['transaction_filters', 'transactions_no_matches', 'transactions'] },
  button_2282: { kind: 'clear', scope: ['invoice_filters', 'invoices_no_matches', 'invoices'] },
  button_927: { kind: 'clear', scope: 'invoice_filters' },
  button_2290: { kind: 'clear', scope: ['suppliers_no_matches', 'suppliers'] },
  button_2298: { kind: 'clear', scope: ['schedules_no_matches', 'schedules'] },
}

export const applyMockFormAction = (current: MockFormState, nodeId?: string): MockFormState => {
  if (nodeId === 'button_1747') return { ...current, fields: { ...current.savedFields } }
  const effect = nodeId ? effects[nodeId] : undefined
  if (!effect) return current
  const scoped = (record: Record<string, string>, inside: boolean) => Object.fromEntries(
    Object.entries(record).filter(([key]) => [effect.scope].flat().some(scope => key.startsWith(`${scope}:`)) === inside),
  )
  if (effect.kind === 'save') return { ...current,
    savedFields: { ...scoped(current.savedFields, false), ...scoped(current.fields, true) } }
  return { ...current, fields: { ...scoped(current.fields, false),
    ...(effect.kind === 'discard' ? scoped(current.savedFields, true) : {}) },
  savedFields: effect.kind === 'clear' ? scoped(current.savedFields, false) : current.savedFields }
}
