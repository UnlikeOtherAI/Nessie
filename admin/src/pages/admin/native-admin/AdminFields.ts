import type { AdminItem } from '../../../lib/native-admin-presentation'

export function textField(id: string, label: string, value: string, change: (next: string) => void,
  options: { limit?: number; placeholder?: string; detail?: string; disabled?: boolean; required?: boolean;
    error?: string; kind?: 'area' | 'field'; verbatim?: boolean } = {}): AdminItem {
  return { id, kind: 'field', label, value, form: 'field-' + id, run: values => change(values[id] ?? ''), ...options }
}

export function pick<T extends string>(id: string, label: string, selected: string,
  options: readonly { value: T; label: string }[], choose: (key: T) => void, empty = ''): AdminItem {
  if (!options.length) return { id, label, kind: 'row', detail: empty }
  return { id, kind: 'select', selected, label, choices: options.map(({ value, label: name }) => ({
    id: value, label: name, run: () => choose(value),
  })) }
}

export function calendarDay(date: Date) {
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, index) => String(part).padStart(index ? 2 : 4, '0')).join('-')
}
