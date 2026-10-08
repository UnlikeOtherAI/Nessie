import { buildNessieResourcePath } from '@nessie/schemas'

/** Name a resolved resource without changing its canonical destination or access. */
export const formatNessieResourceLink = (input: Record<string, unknown>): string => {
  if (typeof input.name !== 'string' || !input.name.trim()) throw new Error('name is required.')
  const path = buildNessieResourcePath(input)
  const label = input.name.replace(/[\\[\]]/g, '\\$&').replace(/[\r\n]/g, ' ')
  return `[${label}](${path})`
}
