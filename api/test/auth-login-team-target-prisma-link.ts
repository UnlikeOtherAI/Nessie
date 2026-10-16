type Row = Record<string, unknown>

/** Exact account-link rows and conditional claim semantics for recovery races. */
export const makeFakeProductAccountLink = (
  productAccountLinks: Row[],
  onRecoveryLinkClaim: ((claimReads: number, rows: Row[]) => void) | undefined,
  record: (key: string) => void,
) => {
  let claimFired = false
  let claimReads = 0
  return {
      findUnique: async ({ where, select }: { where: Row; select?: Row }) => {
        record('productAccountLink.findUnique')
        const key = where.organizationId_userId_productSlug as Row | undefined
        const found = productAccountLinks.find((link) =>
          key !== undefined
          && link.organizationId === key.organizationId
          && link.userId === key.userId
          && link.productSlug === key.productSlug) ?? null
        // The claim's own pre-read selects ONLY `metadata`; the pre-billing
        // proof selects status/uoaSub/uoaTokenVersion. The race seam fires at
        // the START of the claim — after the pre-billing proof (and billing)
        // but before the claim's read + conditional update — so a mutation
        // lands exactly between preflight and the final claim. It never
        // re-fires during the claim itself.
        if (!claimFired && select?.metadata !== undefined) {
          claimFired = true
          claimReads += 1
          onRecoveryLinkClaim?.(claimReads, productAccountLinks)
        }
        // Honor the select projection like Prisma does: the fence reads
        // status/uoaSub/uoaTokenVersion and the claim reads metadata only.
        if (found && select) {
          const projected: Row = {}
          for (const field of Object.keys(select)) {
            if (select[field]) projected[field] = found[field]
          }
          return projected
        }
        return found
      },
      create: async ({ data }: { data: Row }) => {
        record('productAccountLink.create')
        productAccountLinks.push({ ...data })
        return { ...data }
      },
      // Kept alongside the seeded rows so tests can model the race honestly:
      // advance (or null) the exact stored link BEHIND the pre-billing read
      // and prove the conditional claim then refuses.
      __rows: productAccountLinks,
      // uoa-recovery-link.ts claimUoaRecoveryAccountLink: the conditional row
      // claim inside the resolver transaction. The fake applies the same
      // WHERE preconditions Prisma would (org + user + slug + linked + same
      // subject + a NON-NULL epoch within the [gte, lte] bound — a null
      // stored epoch never matches) so a test can advance or null the row
      // behind the pre-billing check and prove the claim refuses — a blind
      // `{ count: 1 }` would test nothing.
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        record('productAccountLink.updateMany')
        const epoch = where.uoaTokenVersion as
          | { gte?: number; lte?: number; not?: unknown }
          | undefined
        const matches = productAccountLinks.filter((link) =>
          link.organizationId === where.organizationId
          && link.userId === where.userId
          && link.productSlug === where.productSlug
          && link.status === where.status
          && link.uoaSub === where.uoaSub
          && link.uoaTokenVersion !== null
          && (epoch?.gte === undefined
            || (link.uoaTokenVersion as number) >= epoch.gte)
          && (epoch?.lte === undefined
            || (link.uoaTokenVersion as number) <= epoch.lte))
        for (const link of matches) {
          Object.assign(link, data)
        }
        return { count: matches.length }
      },
    }
}
