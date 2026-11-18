/**
 * Identifiers this package puts in SQL: physical names from a team
 * database's bookkeeping (`t_<12 hex>`, `c_<12 hex>`), the bookkeeping's own
 * names (`td`, `_seq`, …) and the names made from a team id (`ntd_<32 hex>`).
 * None of them is ever written by a person or a model; anything outside this
 * grammar is refused rather than escaped, so a wrong string fails loudly.
 */
const PHYSICAL_IDENTIFIER = /^[a-z_][a-z0-9_]{0,62}$/

export const isPhysicalIdentifier = (name: string): boolean => PHYSICAL_IDENTIFIER.test(name)

/** `"name"`, for a physical identifier only. */
export const quoteIdent = (name: string): string => {
  if (!PHYSICAL_IDENTIFIER.test(name)) throw new Error('[team-data] refused an identifier outside the physical-name grammar')
  return `"${name}"`
}

/** `"td"."t_…"`: a table in the team database's bookkeeping schema. */
export const quoteTdTable = (physical: string): string => `${quoteIdent('td')}.${quoteIdent(physical)}`
