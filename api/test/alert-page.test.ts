import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'

import { readVisibleAlertPage } from '../src/services/alert-page.js'

type Row = { id: string; createdAt: Date }

// Newest first: row 0 is the most recent. The canonical order is (createdAt, id) descending.
const rows: Row[] = Array.from({ length: 200 }, (_, index) => ({
  id: `00000000-0000-4000-8000-${String(1_000 - index).padStart(12, '0')}`,
  createdAt: new Date(Date.UTC(2026, 10, 3, 12, 0, 0) - Math.floor(index / 2) * 1_000),
}))
const descending = (a: Row, b: Row) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)

type After = [{ createdAt: { lt: Date } }, { createdAt: Date; id: { lt: string } }]
type CandidateArgs = { where: { AND: { OR?: After }[] }; take: number }

/** The recipient's rows, as the window query reads them: after the cursor, newest first, `take` of them. */
const fakePrisma = (windows: number[]) => ({ userAlert: { findMany: async ({ where, take }: CandidateArgs) => {
  windows.push(take)
  const after = where.AND[1]?.OR
  const kept = rows.filter(row => !after || row.createdAt < after[0].createdAt.lt
    || (row.createdAt.getTime() === after[1].createdAt.getTime() && row.id < after[1].id.lt))
  return kept.sort(descending).slice(0, take)
} } }) as unknown as Pick<PrismaClient, 'userAlert'>

const readVisible = (visible: Set<string>) => async (where: unknown): Promise<Row[]> => {
  const ids = new Set((where as { AND: [unknown, { id: { in: string[] } }] }).AND[1].id.in)
  return rows.filter(row => ids.has(row.id) && visible.has(row.id)).sort(descending)
}

test('a page is the first visible rows in order, however many invisible rows come first', async () => {
  // Only every seventh row from row 60 on is visible: the first windows hold none.
  const visible = new Set(rows.filter((_, index) => index >= 60 && index % 7 === 0).map(row => row.id))
  const expected = rows.filter(row => visible.has(row.id)).slice(0, 9)
  const windows: number[] = []
  const page = await readVisibleAlertPage(fakePrisma(windows), {
    recipient: {}, visible: {}, cursor: null, backwards: false, take: 9, read: readVisible(visible),
  })
  assert.deepEqual(page.map(row => row.id), expected.map(row => row.id))
  assert.ok(windows.length > 1, 'a window short of visible rows is followed by a larger one')
  assert.ok(windows.every((size, index) => index === 0 || size >= windows[index - 1]!))
})

test('a page continues exactly after its cursor and stops when the rows run out', async () => {
  const visible = new Set(rows.map(row => row.id))
  const cursor = rows[194]!
  const windows: number[] = []
  const page = await readVisibleAlertPage(fakePrisma(windows), {
    recipient: {}, visible: {}, cursor, backwards: false, take: 9, read: readVisible(visible),
  })
  assert.deepEqual(page.map(row => row.id), rows.slice(195).map(row => row.id))
  assert.deepEqual(windows, [20], 'one short window ends the read')
})

test('a full first window is the only read', async () => {
  const visible = new Set(rows.map(row => row.id))
  const windows: number[] = []
  const page = await readVisibleAlertPage(fakePrisma(windows), {
    recipient: {}, visible: {}, cursor: null, backwards: false, take: 9, read: readVisible(visible),
  })
  assert.deepEqual(page.map(row => row.id), rows.slice(0, 9).map(row => row.id))
  assert.deepEqual(windows, [20])
})

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('recipient windows match a single SQL page in both directions across timestamp ties', async () => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `alert windows ${suffix}` } })
  const user = await prisma.user.create({ data: { email: `alert-windows-${suffix}@example.test` } })
  try {
    const fixture = Array.from({ length: 460 }, (_, index) => ({
      id: randomUUID(), organizationId: organization.id, userId: user.id,
      kind: 'team_invitation' as const, eventKey: `window:${suffix}:${index}`,
      createdAt: new Date(Date.UTC(2026, 10, 4) + Math.floor(index / 2) * 1000),
    }))
    await prisma.userAlert.createMany({ data: fixture })
    const recipient = { organizationId: organization.id, userId: user.id }
    const visible = { ...recipient, id: { in: fixture.filter((_, index) => index % 19 === 0).map(row => row.id) } }
    for (const backwards of [false, true]) {
      const order = backwards ? 'asc' : 'desc'
      const orderBy: Prisma.UserAlertOrderByWithRelationInput[] = [{ createdAt: order }, { id: order }]
      for (const cursor of [null, fixture[218]!]) {
        const comparison = backwards ? 'gt' : 'lt'
        const where: Prisma.UserAlertWhereInput = { AND: [visible, ...(cursor ? [{ OR: [
          { createdAt: { [comparison]: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { [comparison]: cursor.id } },
        ] }] : [])] }
        const expected = await prisma.userAlert.findMany({ where, orderBy, take: 9, select: { id: true } })
        const actual = await readVisibleAlertPage(prisma, {
          recipient, visible, cursor, backwards, take: 9,
          read: (pageWhere, pageOrder) => prisma.userAlert.findMany({
            where: pageWhere, orderBy: pageOrder, select: { id: true },
          }),
        })
        assert.deepEqual(actual, expected, `backwards=${backwards}, cursor=${cursor?.id ?? 'none'}`)
      }
    }
  } finally {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.delete({ where: { id: user.id } })
    await prisma.$disconnect()
  }
})
