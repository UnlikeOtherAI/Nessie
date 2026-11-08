/** Private page identities preserve their original namespace and request-start generation. */
export const financeClientKeys = {
  all: ['finance-clients'] as const,
  page: (identity: string, key: readonly unknown[], boundary: string, cycle: number) =>
    [...financeClientKeys.all, identity, ...key, boundary, cycle] as const,
}
