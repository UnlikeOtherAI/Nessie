import type { Prisma, PrismaClient, UserAlertKind } from '@prisma/client'
import type { KeysetCursor } from '@nessie/schemas'

const MAX_WINDOW = 400

type AlertOrder = Prisma.UserAlertOrderByWithRelationInput[]
export type AlertCandidate = { id: string; kind?: UserAlertKind; createdAt: Date }

/**
 * The first `take` alerts matching `visible`, in keyset order after `cursor`.
 *
 * `visibleUserAlertWhere` compiles to a statement of about 115 joins. Postgres
 * plans it in roughly a tenth of a second, but given a `LIMIT` it searches
 * join orders for the cheapest first rows and planning alone took 8–9 s
 * locally. So the limit goes on the recipient's own rows — one index range,
 * `recipient` — and the visibility predicate is applied to that window by id,
 * with no `LIMIT`. A window holding fewer than `take` visible alerts is
 * followed by a larger one until the recipient's rows run out, so the page is
 * exactly what one ordered, limited query would have returned.
 */
export const readVisibleAlertPage = async <T>(
  prisma: Pick<PrismaClient, 'userAlert'>,
  input: {
    /** Every alert the page could contain, by plain columns only (organisation, recipient, read state). */
    recipient: Prisma.UserAlertWhereInput
    /** The full visibility predicate. */
    visible: Prisma.UserAlertWhereInput
    cursor: KeysetCursor | null
    backwards: boolean
    take: number
    /** Reads the visible alerts of one window, in `orderBy`. */
    read: (
      where: Prisma.UserAlertWhereInput,
      orderBy: AlertOrder,
      candidates: readonly AlertCandidate[],
    ) => Promise<T[]>
  },
): Promise<T[]> => {
  const order = input.backwards ? 'asc' : 'desc'
  const orderBy: AlertOrder = [{ createdAt: order }, { id: order }]
  const comparison = input.backwards ? 'gt' : 'lt'
  const after = (row: KeysetCursor): Prisma.UserAlertWhereInput => ({ OR: [
    { createdAt: { [comparison]: row.createdAt } },
    { createdAt: row.createdAt, id: { [comparison]: row.id } },
  ] })
  const page: T[] = []
  let from = input.cursor
  let window = Math.max(input.take * 2, 20)
  for (;;) {
    const candidates: AlertCandidate[] = await prisma.userAlert.findMany({
      where: { AND: [input.recipient, ...(from ? [after(from)] : [])] },
      orderBy,
      take: window,
      select: { id: true, kind: true, createdAt: true },
    })
    if (candidates.length > 0) {
      page.push(...await input.read(
        { AND: [input.visible, { id: { in: candidates.map(row => row.id) } }] },
        orderBy,
        candidates,
      ))
    }
    const last = candidates.at(-1)
    if (page.length >= input.take || candidates.length < window || !last) return page.slice(0, input.take)
    from = last
    window = Math.min(window * 2, MAX_WINDOW)
  }
}
