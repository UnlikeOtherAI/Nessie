import type { FinanceFormField } from '../lib/interface/catalogue.generated'

export type FinanceText = (key: string, options?: Record<string, string | number>) => string
export type FinanceField<Id extends string = string> = FinanceFormField & {
  id: Id
  disabled: boolean
  error?: string
  maxLength?: number
  input?: 'date' | 'datetime-local' | 'multiline'
}
export type FinanceAction<Id extends string> = { id: Id; label: string; disabled: boolean }
export type FinanceDestination<Id extends string> = FinanceAction<Id> & { path: string }

export function financeField<Id extends string>(
  id: Id, label: string, value: string, details: Partial<Omit<FinanceField<Id>, 'id' | 'label' | 'value'>> = {},
): FinanceField<Id> {
  return { id, label, value, control: 'text', required: false, disabled: false, options: [], ...details }
}

export function financeAction<Id extends string>(id: Id, label: string, disabled = false): FinanceAction<Id> {
  return { id, label, disabled }
}

export function financeDestination<Id extends string>(
  id: Id, label: string, path: string, disabled = false,
): FinanceDestination<Id> {
  return { ...financeAction(id, label, disabled), path }
}
