import { randomBytes } from 'node:crypto'

import { isTableReservedKey, TABLE_KEY_PATTERN } from '@nessie/schemas'

// Keys a person or an agent reads, made from names, and the physical names
// only this package ever puts in SQL. A physical name is generated once and
// never changes; nothing a person or a model wrote becomes one.
// docs/plans/2026-11-17-team-databases/storage.md → "Inside a team database"

export const newTablePhysical = (): string => `t_${randomBytes(6).toString('hex')}`
export const newColumnPhysical = (): string => `c_${randomBytes(6).toString('hex')}`

const slug = (name: string): string => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')

/** Room left for a `_<n>` suffix inside the 63-character key grammar. */
const BASE_LENGTH = 56

/** A key made from a name: `[a-z][a-z0-9_]{0,62}`, before it is made unique. */
export const keyFromName = (name: string, kind: 'table' | 'column'): string => {
  let base = slug(name).slice(0, BASE_LENGTH)
  if (!base) base = kind
  if (!/^[a-z]/.test(base)) base = `${kind === 'table' ? 't' : 'c'}_${base}`.slice(0, BASE_LENGTH)
  return base
}

/** The first of `base`, `base_2`, `base_3`, … that is not taken. A column never takes a reserved key. */
export const uniqueKey = (base: string, taken: ReadonlySet<string>, kind: 'table' | 'column'): string => {
  const free = (key: string) => !taken.has(key) && !(kind === 'column' && isTableReservedKey(key))
  if (free(base) && TABLE_KEY_PATTERN.test(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base.slice(0, BASE_LENGTH)}_${n}`
    if (free(candidate)) return candidate
  }
}

/** A choice's code, made from its label when the choice is created; unique among `taken`. */
export const choiceCodeFromLabel = (label: string, taken: ReadonlySet<string>): string => {
  const base = slug(label).slice(0, BASE_LENGTH) || 'choice'
  if (!taken.has(base)) return base
  for (let n = 2; ; n += 1) {
    const candidate = `${base}_${n}`
    if (!taken.has(candidate)) return candidate
  }
}
