import type { PrismaClient } from '@prisma/client'
import {
  WebsiteChatAppearanceSchema,
  WebsiteChatIntakeSchema,
  WebsiteChatLimitsSchema,
  type WebsiteChatWidget,
  type WebsiteChatWidgetPatch,
} from '@nessie/schemas'
import { advanceCommsEndpointFences } from '@nessie/team-admin'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'

import { WebsiteChatError, websiteChatNotFound, websiteChatRemoved } from './errors.js'
import { lockWebsiteChatEndpoint, parseWebsiteChatSections, readWebsiteChatWidget } from './widget-record.js'

/*
 * One autosave of the widget's page (docs/plans/2026-10-16-website-chat/api.md
 * → Admin routes). Under the endpoint's lock the widget is read again; a patch
 * written against an older revision is refused with the live widget, which the
 * page adopts. Partial sections merge into the stored ones and the whole is
 * validated again; the label renames the channel and the first allowed domain
 * is its address. A change to what a public run may touch — the folders or the
 * limits — advances the send fence of the channel's conversations.
 */

import { assertWebsiteChatIdentity, type WebsiteChatIdentity } from './identity.js'

type Sections = ReturnType<typeof parseWebsiteChatSections>

/** The keys whose values changed, as `section.key`; values are never named. */
const changedKeys = (section: keyof Sections, before: object, after: object): string[] => {
  const was = before as Record<string, unknown>
  const now = after as Record<string, unknown>
  return Object.keys(now)
    .filter((key) => JSON.stringify(was[key]) !== JSON.stringify(now[key]))
    .map((key) => `${section}.${key}`)
}

export const patchWebsiteChat = async (
  prisma: PrismaClient,
  input: {
    organizationId: string
    identity: WebsiteChatIdentity
    endpointId: string
    actorUserId: string
    patch: WebsiteChatWidgetPatch
    /** The patch's folders once admitted for the caller; absent when the patch names none. */
    answerSpaceIds?: readonly string[]
    scriptUrl: string
    now: Date
  },
): Promise<WebsiteChatWidget> => {
  if (input.identity.endpointId !== input.endpointId
    || input.identity.actor.tenant.organizationId !== input.organizationId
    || input.identity.actor.actor.actorId !== input.actorUserId) throw new UoaEntitlementAuthorizationError('denied')
  const read = { endpointId: input.endpointId, scriptUrl: input.scriptUrl, now: input.now, identity: input.identity }
  const outcome = await prisma.$transaction(async (tx) => {
    await lockWebsiteChatEndpoint(tx, input.endpointId)
    await assertWebsiteChatIdentity(tx, input.identity)
    const endpoint = await tx.commsEndpoint.findUnique({
      where: { id: input.endpointId },
      select: { provider: true, status: true, label: true, websiteChat: true },
    })
    const row = endpoint?.websiteChat
    if (!endpoint || endpoint.provider !== 'web' || !row) throw websiteChatNotFound()
    if (row.revision !== input.patch.revision) {
      return { stale: await readWebsiteChatWidget(tx, read) }
    }
    if (endpoint.status === 'disconnected') throw websiteChatRemoved()

    const current = parseWebsiteChatSections(row)
    const next: Sections = {
      appearance: WebsiteChatAppearanceSchema.parse({ ...current.appearance, ...input.patch.appearance }),
      intake: WebsiteChatIntakeSchema.parse({ ...current.intake, ...input.patch.intake }),
      limits: WebsiteChatLimitsSchema.parse({ ...current.limits, ...input.patch.limits }),
    }
    const label = input.patch.label ?? endpoint.label
    const answerSpaceIds = input.answerSpaceIds ? [...input.answerSpaceIds] : row.answerSpaceIds
    const sectionChanges = (['appearance', 'intake', 'limits'] as const)
      .flatMap((section) => changedKeys(section, current[section], next[section]))
    const changed = [
      ...(label !== endpoint.label ? ['label'] : []),
      ...sectionChanges,
      ...(JSON.stringify(answerSpaceIds) !== JSON.stringify(row.answerSpaceIds) ? ['answerSources'] : []),
    ]
    if (changed.length === 0) return { widget: await readWebsiteChatWidget(tx, read) }

    await tx.commsWebsiteChatWidget.update({
      where: { endpointId: input.endpointId },
      data: {
        appearance: next.appearance,
        intake: next.intake,
        limits: next.limits,
        answerSpaceIds,
        revision: row.revision + 1,
      },
    })
    await tx.commsEndpoint.update({
      where: { id: input.endpointId },
      data: { label, address: next.limits.allowedDomains[0] ?? '' },
    })
    if (changed.some((key) => key === 'answerSources' || key.startsWith('limits.'))) {
      await advanceCommsEndpointFences(tx, input.endpointId)
    }
    await tx.commsActivity.create({ data: {
      organizationId: input.organizationId,
      endpointId: input.endpointId,
      actorUserId: input.actorUserId,
      kind: 'website_chat_changed',
      detail: { changed },
    } })
    return { widget: await readWebsiteChatWidget(tx, read) }
  })
  if ('stale' in outcome) {
    throw new WebsiteChatError(409, 'REVISION_STALE', 'Updated by someone else just now',
      { widget: outcome.stale })
  }
  if (!outcome.widget) throw websiteChatNotFound()
  return outcome.widget
}
