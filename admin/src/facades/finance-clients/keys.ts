/** Private page identities preserve their namespace and mount-owned read generation. */
export const financeClientKeys = {
  all: ['finance-clients'] as const,
  page: (identity: string, key: readonly unknown[], boundary: string, owner: string, cycle: number) =>
    [...financeClientKeys.all, identity, ...key, boundary, owner, cycle] as const,
}
