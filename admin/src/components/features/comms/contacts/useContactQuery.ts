import { useDebouncedValue } from '../../../../hooks/useDebouncedValue'

// Delay the next lookup, but withdraw the previous choices as soon as the text changes.
export function useContactQuery(draft: string) {
  const term = draft.trim()
  const settled = useDebouncedValue(term, 250)
  const waiting = term !== '' && term !== settled
  return { query: waiting ? '' : term, waiting }
}
