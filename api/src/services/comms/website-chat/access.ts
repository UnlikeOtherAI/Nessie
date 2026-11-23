import type { KnowledgeProvider, SpaceViewer } from '@nessie/knowledge'
import {
  isAdminActor,
  WebsiteChatCreateResponseSchema,
  WebsiteChatKeyRotationSchema,
  WebsiteChatSupportEnabledSchema,
  type AuthorizedActionContext,
  type WebsiteChatCreateInput,
  type WebsiteChatWidgetPatch,
} from '@nessie/schemas'
import { CommsEndpointAgentError } from '@nessie/team-admin'

import { PublicOriginConfigError } from '../../../lib/public-origin.js'
import { visibleCommsTeamIds } from '../access.js'
import { findManagedCommsEndpoint } from '../endpoint-manager.js'
import { admitWebsiteChatAnswerSources, listWebsiteChatFolderCandidates } from './answer-sources.js'
import { WebsiteChatError, websiteChatNotFound } from './errors.js'
import { createWebsiteChat, removeWebsiteChat, rotateWebsiteChatKey } from './lifecycle.js'
import { patchWebsiteChat } from './patch.js'
import { enableWebsiteChatSupport, type WebsiteChatSupportDeps } from './support.js'
import { readWebsiteChatWidget, websiteChatScriptUrl } from './widget-record.js'

/** Present the same refusal, including the current widget on a stale revision, through HTTP and MCP. */
export const websiteChatRefusal = (error: unknown): {
  status: number
  code: string
  error: string
  details?: Record<string, unknown>
} => {
  if (error instanceof WebsiteChatError || error instanceof CommsEndpointAgentError) {
    return { status: error.status, code: error.code, error: error.message,
      ...(error.details ? { details: error.details } : {}) }
  }
  if (error instanceof PublicOriginConfigError) {
    return { status: 500, code: error.code,
      error: 'The server cannot determine its public origin; set NESSIE_API_PUBLIC_URL' }
  }
  throw error
}

type WebsiteChatAccessDeps = Pick<WebsiteChatSupportDeps, 'prisma' | 'fileService'> & {
  knowledge: { provider: KnowledgeProvider; buildViewer: (actor: AuthorizedActionContext) => Promise<SpaceViewer> }
}

const actorIds = (actor: AuthorizedActionContext) => ({
  organizationId: actor.tenant.organizationId, actorUserId: actor.actor.actorId,
})

export const createWebsiteChatAccess = ({ prisma, knowledge, fileService }: WebsiteChatAccessDeps) => ({
  creator(actor: AuthorizedActionContext) {
    if (!isAdminActor(actor)) {
      throw new WebsiteChatError(403, 'FORBIDDEN', 'Only an administrator can add a website chat')
    }
    return async (chat: WebsiteChatCreateInput) => {
      const teamId = actor.tenant.teamId
      if (!teamId || !(await visibleCommsTeamIds(prisma, actor)).includes(teamId)) {
        throw new WebsiteChatError(403, 'FORBIDDEN', 'Join this team before adding a website chat to it')
      }
      const created = await createWebsiteChat(prisma, { ...actorIds(actor), actorContext: actor, teamId, chat })
      return WebsiteChatCreateResponseSchema.parse(created)
    }
  },
  async managed(actor: AuthorizedActionContext, endpointId: string) {
    const endpoint = await findManagedCommsEndpoint(prisma, actor, endpointId)
    if (endpoint?.provider !== 'web') throw websiteChatNotFound()

    const target = { ...actorIds(actor), endpointId: endpoint.id }
    const readInput = (getOrigin: () => string) => ({
      scriptUrl: websiteChatScriptUrl(getOrigin()), now: new Date(),
    })
    const folderViewer = async () => ({
      organizationId: target.organizationId, viewer: await knowledge.buildViewer(actor),
    })
    return {
      async read(getOrigin: () => string) {
        const widget = await readWebsiteChatWidget(prisma, { endpointId: target.endpointId, ...readInput(getOrigin) })
        if (!widget) throw websiteChatNotFound()
        return widget
      },
      async update(patch: WebsiteChatWidgetPatch, getOrigin: () => string) {
        const answerSpaceIds = patch.answerSources
          ? await admitWebsiteChatAnswerSources(knowledge.provider, {
            ...await folderViewer(), spaceIds: patch.answerSources.map((source) => source.spaceId),
          })
          : undefined
        return patchWebsiteChat(prisma, {
          ...target, ...readInput(getOrigin), actorContext: actor, patch,
          ...(answerSpaceIds ? { answerSpaceIds } : {}),
        })
      },
      async rotateKey(getOrigin: () => string) {
        const scriptUrl = websiteChatScriptUrl(getOrigin())
        const rotated = await rotateWebsiteChatKey(prisma, target)
        return WebsiteChatKeyRotationSchema.parse({ ...rotated, scriptUrl })
      },
      remove: () => removeWebsiteChat(prisma, target),
      async folderCandidates() {
        return { spaces: await listWebsiteChatFolderCandidates(knowledge.provider, await folderViewer()) }
      },
      async enableSupport() {
        const enabled = await enableWebsiteChatSupport(
          { prisma, knowledge: knowledge.provider, fileService }, actor, endpoint.id,
        )
        return WebsiteChatSupportEnabledSchema.parse(enabled)
      },
    }
  },
})

export type ManagedWebsiteChat = Awaited<ReturnType<ReturnType<typeof createWebsiteChatAccess>['managed']>>
