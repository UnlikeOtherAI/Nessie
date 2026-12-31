import {
  HOME_WIDGET_LIMITS, HomeWidgetSavedSchema,
  type HomeWidgetSaveBody, type HomeWidgetSaved, type HomeWidgetSaveResult,
} from '@nessie/schemas'
import { Prisma, type PrismaClient } from '@prisma/client'

/**
 * A person's widgets as their Android phones share them. Android has no iCloud,
 * so this is the place an iPhone does not need. It works as iCloud does there:
 * the later change of a widget wins, and a deleted one is remembered for a
 * while, so a phone that was away does not bring it back.
 */

/** A deletion is remembered this long, and a design nobody's phone asks for is kept this long. */
const KEPT_MS = 180 * 24 * 60 * 60_000
/** A read moves the expiry, but not more than once in this time. */
const RENEW_MS = 7 * 24 * 60 * 60_000

type Owner = { userId: string; teamId: string; organizationId: string }

const LISTED = { widgetId: true, design: true, pictureId: true, changedAt: true } as const
type Listed = Prisma.HomeWidgetDesignGetPayload<{ select: typeof LISTED }>

/** Null for a design today's schema refuses: the phone keeps its own copy and nothing is deleted. */
const saved = (row: Listed): HomeWidgetSaved | null => {
  const parsed = HomeWidgetSavedSchema.safeParse({
    id: row.widgetId, changedAt: row.changedAt.getTime(), design: row.design, pictureId: row.pictureId,
  })
  return parsed.success ? parsed.data : null
}

/** The deleted ones too. The pictures are read one by one. */
export const listHomeWidgetDesigns = async (prisma: PrismaClient, owner: Owner): Promise<HomeWidgetSaved[]> => {
  const now = Date.now()
  const live = { ...owner, design: { not: Prisma.AnyNull } }
  await prisma.homeWidgetDesign.updateMany({
    where: { ...live, expiresAt: { lt: new Date(now + KEPT_MS - RENEW_MS) } }, data: { expiresAt: new Date(now + KEPT_MS) },
  })
  const rows = await prisma.homeWidgetDesign.findMany({
    where: { ...owner, expiresAt: { gt: new Date(now) } }, select: LISTED, orderBy: { changedAt: 'desc' },
  })
  return rows.flatMap(row => saved(row) ?? [])
}

export const readHomeWidgetPicture = async (
  prisma: PrismaClient, owner: Owner, widgetId: string, pictureId: string,
): Promise<Buffer | null> => {
  const row = await prisma.homeWidgetDesign.findFirst({
    where: { ...owner, widgetId, pictureId }, select: { picture: true },
  })
  return row?.picture ? Buffer.from(row.picture) : null
}

type Change = Pick<Prisma.HomeWidgetDesignUncheckedUpdateManyInput, 'design' | 'pictureId' | 'picture'>

/** A phone whose clock runs ahead must not win over every later change. */
const change = async (
  prisma: PrismaClient, owner: Owner, widgetId: string, changedAt: number, next: Change,
): Promise<{ applied: boolean; row: Listed }> => {
  const at = new Date(Math.min(changedAt, Date.now()))
  const data = { ...next, changedAt: at, expiresAt: new Date(Date.now() + KEPT_MS) }
  const own = { userId: owner.userId, teamId: owner.teamId, widgetId }
  let applied = (await prisma.homeWidgetDesign.createMany({
    data: { ...own, organizationId: owner.organizationId, ...data } as Prisma.HomeWidgetDesignCreateManyInput,
    skipDuplicates: true,
  })).count === 1
  // Compared and written in one statement, so two phones cannot both win.
  applied ||= (await prisma.homeWidgetDesign.updateMany({ where: { ...own, changedAt: { lt: at } }, data })).count === 1
  const row = await prisma.homeWidgetDesign.findUniqueOrThrow({
    where: { userId_teamId_widgetId: own }, select: LISTED,
  })
  return { applied, row }
}

const isJpeg = (bytes: Buffer): boolean => bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff

export type HomeWidgetSaveRefusal = 'PICTURE_REQUIRED' | 'PICTURE_INVALID' | 'TOO_MANY_WIDGETS' | 'UNREADABLE'

export const saveHomeWidgetDesign = async (
  prisma: PrismaClient, owner: Owner, widgetId: string, body: HomeWidgetSaveBody,
): Promise<{ ok: true; result: HomeWidgetSaveResult } | { ok: false; code: HomeWidgetSaveRefusal }> => {
  const others = await prisma.homeWidgetDesign.count({
    where: { ...owner, widgetId: { not: widgetId }, design: { not: Prisma.AnyNull } },
  })
  if (others >= HOME_WIDGET_LIMITS.widgets) return { ok: false, code: 'TOO_MANY_WIDGETS' }
  let picture: Pick<Change, 'picture' | 'pictureId'> = { picture: null, pictureId: null }
  if (body.picture) {
    const bytes = body.picture.data ? Buffer.from(body.picture.data, 'base64')
      : await readHomeWidgetPicture(prisma, owner, widgetId, body.picture.id)
    if (!bytes) return { ok: false, code: 'PICTURE_REQUIRED' }
    if (bytes.length > HOME_WIDGET_LIMITS.pictureBytes || !isJpeg(bytes)) return { ok: false, code: 'PICTURE_INVALID' }
    picture = { picture: new Uint8Array(bytes), pictureId: body.picture.id }
  }
  const { applied, row } = await change(prisma, owner, widgetId, body.changedAt,
    { design: body.design as unknown as Prisma.InputJsonValue, ...picture })
  const widget = saved(row)
  return widget ? { ok: true, result: { applied, widget } } : { ok: false, code: 'UNREADABLE' }
}

export const deleteHomeWidgetDesign = async (
  prisma: PrismaClient, owner: Owner, widgetId: string, changedAt: number,
): Promise<HomeWidgetSaveResult | null> => {
  const { applied, row } = await change(prisma, owner, widgetId, changedAt,
    { design: Prisma.DbNull, picture: null, pictureId: null })
  const widget = saved(row)
  return widget && { applied, widget }
}
