import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { AgentEditAuthorityError, assertAgentFieldAuthority, findEntitledAgent,
  resolveSelectedTeamManagement } from '@nessie/team-admin'
import { z } from 'zod'
import type { RouteDeps } from '../../../routes/types.js'
import { discoverTelephoneModels } from './ledger-telephone-models.js'

export const TelephoneVoiceAgentId = z.string().uuid()
export const TelephoneVoiceChoice = z.object({
  enabled: z.boolean(), provider: z.literal('openai').nullable(),
  model: z.string().min(1).max(200).nullable(), voice: z.string().min(1).max(200).nullable(),
}).strict()
export const TelephoneVoiceInput = TelephoneVoiceChoice.refine(
  value => !value.enabled || Boolean(value.provider && value.model && value.voice),
)

export class AgentTelephoneVoiceError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
    this.name = 'AgentTelephoneVoiceError'
  }
}

const selectedTeam = (actor: AuthorizedActionContext) => {
  if (actor.actor.actorType !== 'user') throw new AgentTelephoneVoiceError(403, 'FORBIDDEN', 'User actor required')
  if (!actor.tenant.teamId) throw new AgentTelephoneVoiceError(403, 'TEAM_REQUIRED', 'Select a team first')
  return actor.tenant.teamId
}

const parseStoredTelephoneVoice = (value: unknown): {
  enabled: boolean; provider: string; model: string; voice: string
} | null => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const row = value as Record<string, unknown>
  if (typeof row.provider !== 'string' || typeof row.model !== 'string' || typeof row.voice !== 'string') return null
  return {
    enabled: row.enabled !== false,
    provider: row.provider,
    model: row.model,
    voice: row.voice,
  }
}

const agentSelect = {
  id: true, organizationId: true, teamId: true, ownerUserId: true,
  visibility: true, systemManaged: true, agentKind: true, todosEnabled: true,
  telephoneVoice: true,
} satisfies Prisma.AgentSelect
type VoiceAgent = Prisma.AgentGetPayload<{ select: typeof agentSelect }>

const notFound = () => new AgentTelephoneVoiceError(404, 'AGENT_NOT_FOUND', 'Agent not found')
const forbidden = () => new AgentTelephoneVoiceError(403, 'VOICE_SETTINGS_FORBIDDEN',
  'Telephone voice settings could not be saved')

type VoiceDependencies = Pick<RouteDeps, 'prisma' | 'isAgentAccessibleToActor' | 'ledgerIdentity' | 'uoaAssuranceResolver'>

/** The same model catalogue and per-agent authority serve Settings and paired agents. */
export const createAgentTelephoneVoice = (deps: VoiceDependencies) => {
  const { prisma } = deps
  const discover = (actor: AuthorizedActionContext) =>
    discoverTelephoneModels({ actorContext: actor, ledgerIdentity: deps.ledgerIdentity })
  const accessibleAgent = async (actor: AuthorizedActionContext, agentId: string) => {
    const teamId = selectedTeam(actor)
    const agent = await prisma.agent.findFirst({ where: { id: agentId,
      organizationId: actor.tenant.organizationId,
      OR: [{ teamId }, { systemManaged: true }], deletedAt: null },
    select: agentSelect })
    if (!agent) throw notFound()
    const visible = agent.systemManaged
      ? await findEntitledAgent(prisma, agentId, {
        userId: actor.actor.actorId,
        organizationId: actor.tenant.organizationId,
        teamId: selectedTeamIdOf(actor.tenant),
        includeUnbound: isAdminActor(actor),
        includeSystemManaged: true,
        sourceActor: actor,
      }) !== null
      : await deps.isAgentAccessibleToActor(actor, agentId)
    if (!visible) throw notFound()
    return { agent, teamId }
  }

  const assertCanChooseVoice = async (client: PrismaClient | Prisma.TransactionClient,
    actor: AuthorizedActionContext, teamId: string, agent: VoiceAgent) => {
    if (agent.systemManaged && agent.agentKind === 'personal_assistant') {
      const access = await resolveSelectedTeamManagement(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver })
      if (!access.canManageOrganization) throw forbidden()
      return
    }
    await assertAgentFieldAuthority(client, { organizationId: actor.tenant.organizationId,
      ...(actor.actionContext.uoaIdentity ? { sourceActor: actor } : {}),
      uoaIdentity: actor.actionContext.uoaIdentity, userId: actor.actor.actorId, teamId }, agent, {})
  }

  return {
    models: async (actor: AuthorizedActionContext) => {
      selectedTeam(actor)
      try { return await discover(actor) }
      catch { throw new AgentTelephoneVoiceError(503, 'VOICE_MODELS_UNAVAILABLE', 'Telephone models are unavailable') }
    },
    get: async (actor: AuthorizedActionContext, agentId: string) => {
      const { agent } = await accessibleAgent(actor, agentId)
      const choice = parseStoredTelephoneVoice(agent.telephoneVoice)
      return { enabled: choice?.enabled ?? false, provider: choice?.provider ?? null,
        model: choice?.model ?? null, voice: choice?.voice ?? null }
    },
    set: async (actor: AuthorizedActionContext, agentId: string, body: z.infer<typeof TelephoneVoiceInput>) => {
      const { agent, teamId } = await accessibleAgent(actor, agentId)
      try {
        await assertCanChooseVoice(prisma, actor, teamId, agent)
        const { enabled, provider, model, voice } = body
        const choice = enabled && provider && model && voice ? { enabled: true, provider, model, voice } : null
        if (choice) {
          const discovery = await discover(actor)
          if (!discovery.models.some(entry => entry.provider === provider && entry.model === model
            && entry.voices.some(option => option.voice === voice))) {
            throw new AgentTelephoneVoiceError(409, 'VOICE_MODEL_UNAVAILABLE', 'This telephone model or voice is unavailable')
          }
        }
        await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM agents WHERE id = ${agentId}::uuid FOR UPDATE`
          const current = await tx.agent.findFirst({ where: { id: agentId,
            organizationId: actor.tenant.organizationId, teamId, deletedAt: null }, select: agentSelect })
          if (!current) throw notFound()
          await assertCanChooseVoice(tx, actor, teamId, current)
          if (choice) {
            await tx.agent.update({
              where: { id: agentId },
              data: { telephoneVoice: { ...choice, updatedAt: new Date().toISOString() } },
            })
          } else {
            const existing = parseStoredTelephoneVoice(current.telephoneVoice)
            if (existing) {
              await tx.agent.update({
                where: { id: agentId },
                data: { telephoneVoice: { ...existing, enabled: false, updatedAt: new Date().toISOString() } },
              })
            }
          }
        })
        return body
      } catch (error) {
        if (error instanceof AgentTelephoneVoiceError) throw error
        if (error instanceof AgentEditAuthorityError) throw forbidden()
        throw new AgentTelephoneVoiceError(503, 'VOICE_SETTINGS_UNAVAILABLE', 'Telephone voice settings are unavailable')
      }
    },
  }
}
