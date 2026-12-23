import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerAttribution } from '@nessie/runtime'
import { parseStoredAgentAvatarStyle, type AgentAvatarPreset } from '@nessie/schemas'

import { copyStockPortrait, stockAvatarFields, type StockPortrait } from './agent-portrait-stock.js'
import { templatePortraitFor } from './agent-templates/portraits.js'
import { resolveOfferedRecruit } from './recruits/offered.js'

/**
 * Keeps a hired recruit's stock portrait the picture that ships
 * (docs/standards/agent-portraits.md, "Stock portraits"). A hire copies the
 * shipped picture into its team and records which picture that was
 * (`Agent.avatarStockDigest`). When the picture is redrawn, the reconcile job
 * of the deploy that ships it copies the new one over every copy of the old.
 * A copy older than the record is of a picture nobody can name, so it is
 * replaced once. A drawn or uploaded portrait, and a copy of a published
 * template's own picture, are never touched.
 */

const COMPONENT = 'api.reconcile.recruit-stock-portraits'

export type RecruitStockRefresh = { examined: number; failed: number; refreshed: number }

type RefreshFiles = Pick<FileService, 'delete' | 'openStream' | 'store'>

/** The shipped picture a hire of this recruit receives today in a style; null when it is not a shipped one. */
const shippedPicture = async (
  prisma: PrismaClient,
  key: string,
  preset: AgentAvatarPreset,
): Promise<StockPortrait | null> => {
  const recruit = await resolveOfferedRecruit(prisma, key)
  if (!recruit) return null
  const picture = await templatePortraitFor(prisma, {
    isLead: true, key: recruit.key, memberId: recruit.lead.id, style: { preset },
  })
  return picture && !picture.own && picture.stock.digest ? picture.stock : null
}

export const refreshRecruitStockPortraits = async (
  prisma: PrismaClient,
  files: RefreshFiles,
  options: {
    /** Told of each copy that could not be made; the next run tries it again. */
    onFailure?: (agentId: string, error: unknown) => void
    /** One organisation's agents only; every organisation's without it. */
    organizationId?: string
  } = {},
): Promise<RecruitStockRefresh> => {
  const agents = await prisma.agent.findMany({
    orderBy: { createdAt: 'asc' },
    select: {
      avatarAttachmentId: true, avatarStockDigest: true, avatarStyle: true, id: true, organizationId: true,
      recruitKey: true, teamId: true,
    },
    where: {
      avatarAttachmentId: { not: null }, avatarOrigin: 'stock', deletedAt: null, recruitKey: { not: null },
      teamId: { not: null },
      ...(options.organizationId ? { organizationId: options.organizationId } : {}),
    },
  })
  const shipped = new Map<string, Promise<StockPortrait | null>>()
  const summary: RecruitStockRefresh = { examined: agents.length, failed: 0, refreshed: 0 }
  for (const agent of agents) {
    const style = parseStoredAgentAvatarStyle(agent.avatarStyle)
    if (!agent.recruitKey || !agent.organizationId || !agent.teamId || !style || style.preset === 'custom') continue
    const { preset } = style
    const known = `${agent.recruitKey}\n${preset}`
    const reading = shipped.get(known) ?? shippedPicture(prisma, agent.recruitKey, preset)
    shipped.set(known, reading)
    try {
      const stock = await reading
      if (!stock || stock.digest === agent.avatarStockDigest) continue
      const place = { organizationId: agent.organizationId, teamId: agent.teamId }
      const attribution: LedgerAttribution = {
        actorId: COMPONENT, actorType: 'system', agentId: agent.id, systemComponent: COMPONENT, ...place,
      }
      const copied = await copyStockPortrait(files, stock, { ...place, uploaderId: null }, attribution)
      if (!copied) continue
      // Only over the copy this run read: a picture somebody set meanwhile wins, and this copy goes.
      const { count } = await prisma.agent.updateMany({
        data: stockAvatarFields(copied, stock),
        where: { avatarAttachmentId: agent.avatarAttachmentId, avatarOrigin: 'stock', deletedAt: null, id: agent.id },
      })
      if (count) summary.refreshed += 1
      else await files.delete(copied.avatarAttachmentId, place.organizationId, attribution)
    } catch (error) {
      summary.failed += 1
      options.onFailure?.(agent.id, error)
    }
  }
  return summary
}
