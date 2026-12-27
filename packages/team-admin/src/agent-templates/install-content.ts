import type { PrismaClient } from '@prisma/client'
import {
  attributionFromActorContext,
  BUILTIN_TOOL_DEFINITIONS,
  stripProtectedExplicitToolPolicy,
  type FileService,
} from '@nessie/runtime'
import { isAdminActor, type AgentModelTier, type AuthorizedActionContext } from '@nessie/schemas'
import { type AgentPackage, type AgentPackageAgent } from '@nessie/schemas/agent-packages'

import { generateAvatarForNewAgent, generatedAvatarFields } from '../agent-avatar-generation.js'
import { resolveAgentAvatarStyleSafely } from '../agent-avatar-style.js'
import { AgentModelSelectionError } from '../agent-model-selection-error.js'
import { assertAgentModelSelection } from '../agent-model-selection.js'
import { copyStockPortrait, stockAvatarFields } from '../agent-portrait-stock.js'
import { writeInstalledChecklists, writeInstalledDocuments, type InstallDocument } from '../agent-store/install/content.js'
import { connectedAppToolsLeftOff } from '../agent-store/install/tool-policy.js'
import { toolPolicyKeepingCategories } from '../category-tool-policy.js'
import type { AgentPackageInstallDeps, PackageAgent } from './install.js'
import { AGENT_PACKAGE_AFTER_IMPORT, AGENT_PACKAGE_INSTALL } from './package-files.js'
import { templatePortraitFor } from './portraits.js'

/*
 * What a package gives each agent it makes beyond the agent row itself
 * (docs/standards/agent-templates.md → "Installing a package"): its tools as
 * they were switched, its settings as wishes, its documents and checklists,
 * the lead's two notes, and its picture. Everything here goes through the
 * writer the same thing has everywhere else, and nothing here grants a tool,
 * connects an app or lifts a setting past what the person adding it may set.
 */

const ORDINARY_BUILTINS = new Set(BUILTIN_TOOL_DEFINITIONS.map((tool) => tool.id))

/**
 * The new agent's tool policy. Listed one by one, its ordinary tools are
 * switched exactly as the package says, and of this team's connected apps it
 * keeps only the tools it used; nothing is connected for it. Listed as
 * categories, every ordinary tool outside them starts off. A tool this build
 * does not know, or one only a grant may switch, is dropped.
 */
export const packageToolPolicy = async (
  prisma: PrismaClient,
  place: { organizationId: string; teamId: string | null },
  member: AgentPackageAgent,
): Promise<Record<string, boolean> | undefined> => {
  if (!member.tools && !member.toolCategories && !member.apps) return undefined
  // Categories and individual switches are alternative ways to select builtins.
  // A connected-app selection can accompany either, including an empty list.
  const switched: Record<string, boolean> = member.toolCategories
    ? toolPolicyKeepingCategories(member.toolCategories) : {}
  for (const id of member.tools?.off ?? []) if (ORDINARY_BUILTINS.has(id)) switched[id] = false
  for (const id of member.tools?.on ?? []) if (ORDINARY_BUILTINS.has(id)) switched[id] = true
  const policy = await stripProtectedExplicitToolPolicy(prisma, switched)
  if (member.apps && place.teamId) {
    const kept = new Map(member.apps.map((app) => [app.catalogueKey, new Set(app.toolIds)]))
    Object.assign(policy, await connectedAppToolsLeftOff(prisma, { ...place, teamId: place.teamId }, kept))
  }
  return policy
}

/**
 * Thinking as this person may set it on this level. A package states a wish:
 * a level that does not offer it, or a team that does not offer the level,
 * leaves Standard instead of refusing the whole team.
 */
export const packageAgentThinking = async (
  prisma: PrismaClient,
  deps: AgentPackageInstallDeps,
  actor: AuthorizedActionContext,
  teamId: string | null,
  member: AgentPackageAgent,
  modelTier: AgentModelTier | undefined,
): Promise<'quick' | 'deep' | undefined> => {
  if (!member.thinking) return undefined
  try {
    await assertAgentModelSelection(prisma, {
      ...deps.models,
      actingUserId: actor.actor.actorId,
      model: null,
      modelTier: modelTier ?? null,
      organizationId: actor.tenant.organizationId,
      provider: null,
      sourceActor: actor,
      teamId,
      thinking: member.thinking,
    })
    return member.thinking
  } catch (error) {
    if (error instanceof AgentModelSelectionError) return undefined
    throw error
  }
}

/** The settings a package carries, as `createAgentRecord` takes them. To-dos keep their owner-or-admin gate. */
export const packageAgentSettings = (actor: AuthorizedActionContext, member: AgentPackageAgent) => {
  const settings = member.settings
  return {
    ...(settings?.effort ? { effort: settings.effort } : {}),
    ...(settings?.contextStrategy ? { contextStrategy: settings.contextStrategy } : {}),
    ...(settings?.todosEnabled && isAdminActor(actor) ? { todosEnabled: true } : {}),
    ...(settings?.voiceName ? { voiceName: settings.voiceName } : {}),
    ...(settings?.runLimits ? { runLimits: settings.runLimits } : {}),
    ...(settings?.defaultRunCreditCap ? { defaultRunCreditCap: settings.defaultRunCreditCap } : {}),
    ...(member.portraitBackground ? { avatarBackgroundColor: member.portraitBackground } : {}),
  }
}

const folderOf = (path: string): string | null => {
  const at = path.lastIndexOf('/')
  return at < 0 ? null : path.slice(0, at)
}

/**
 * The agent's documents and checklists, and for the lead the package's two
 * notes at the top of its Documents, where it reads them in its first
 * conversation and a person finds them afterwards. An agent in no team has no
 * place for either and keeps its instructions only.
 */
export const writePackageContent = async (
  prisma: PrismaClient,
  deps: AgentPackageInstallDeps,
  files: FileService,
  actor: AuthorizedActionContext,
  input: { agent: PackageAgent; notes: Pick<AgentPackage, 'afterImport' | 'install'> | null; teamId: string | null },
): Promise<void> => {
  const { agent, notes, teamId } = input
  if (!teamId) return
  const documents: InstallDocument[] = [
    ...(notes?.install
      ? [{ documentRole: 'procedure', folder: null, text: notes.install, title: AGENT_PACKAGE_INSTALL }] : []),
    ...(notes?.afterImport
      ? [{ documentRole: 'procedure', folder: null, text: notes.afterImport, title: AGENT_PACKAGE_AFTER_IMPORT }] : []),
    ...(agent.member.documents ?? []).map((document) => ({
      documentRole: document.role, folder: folderOf(document.path), text: document.body, title: document.title,
    })),
  ]
  const checklists = agent.member.checklists ?? []
  if (documents.length === 0 && checklists.length === 0) return
  const context = {
    actor,
    agent: { homeChannelId: agent.homeChannelId, id: agent.id, name: agent.name },
    attribution: attributionFromActorContext(actor, { agentId: agent.id, systemComponent: 'agent-package' }),
    deps: { files, knowledge: deps.knowledge },
    place: { organizationId: actor.tenant.organizationId, teamId },
    prisma,
  }
  await writeInstalledDocuments(context, documents)
  await writeInstalledChecklists(context, checklists.map((checklist) => ({
    description: checklist.description ?? null, name: checklist.name, steps: checklist.steps,
  })))
}

/**
 * A drawn portrait for each agent that has none. A picture is never worth
 * failing for, so every failure is reported and swallowed, and a picture
 * somebody set meanwhile wins over this automatic one.
 */
export const drawPackagePortraits = async (
  prisma: PrismaClient,
  deps: AgentPackageInstallDeps,
  actor: AuthorizedActionContext,
  agents: readonly PackageAgent[],
  teamId: string | null,
): Promise<void> => {
  const generation = deps.avatarGeneration
  if (!generation || agents.length === 0) return
  const place = { organizationId: actor.tenant.organizationId, teamId }
  await Promise.all(agents.map(async (agent) => {
    try {
      const generated = await generateAvatarForNewAgent({
        ...generation,
        actorContext: actor,
        agent: { name: agent.name, role: agent.member.role, systemPrompt: agent.member.instructions },
        fileService: deps.files,
        style: await resolveAgentAvatarStyleSafely(prisma, place),
      })
      if (!generated) return
      await prisma.agent.updateMany({
        data: generatedAvatarFields(generated),
        where: { avatarAttachmentId: null, deletedAt: null, id: agent.id, organizationId: place.organizationId },
      })
    } catch (error) {
      generation.onFailure?.(error)
    }
  }))
}

/**
 * Each new agent's picture (docs/standards/agent-portraits.md). The template's
 * own picture in the team's style is copied at no charge, as a shop agent's
 * is; a built-in lead takes the stock that ships with Nessie; an agent whose
 * template holds only the picture it came with takes that, recorded as a
 * person's own so no restyle replaces it. Only an agent with none of these is
 * drawn, as any new agent is.
 */
export const givePackagePortraits = async (
  prisma: PrismaClient,
  deps: AgentPackageInstallDeps,
  actor: AuthorizedActionContext,
  input: { agents: readonly PackageAgent[]; key: string; leadId: string; teamId: string | null },
): Promise<void> => {
  const { teamId } = input
  const organizationId = actor.tenant.organizationId
  const toDraw: PackageAgent[] = []
  const style = teamId ? await resolveAgentAvatarStyleSafely(prisma, { organizationId, teamId }) : null
  for (const agent of input.agents) {
    let given = false
    try {
      const picture = teamId && style ? await templatePortraitFor(prisma, {
        isLead: agent.id === input.leadId, key: input.key, memberId: agent.member.id, style,
      }) : null
      const copied = picture && teamId
        ? await copyStockPortrait(deps.files, picture.stock,
          { organizationId, teamId, uploaderId: actor.actor.actorId },
          attributionFromActorContext(actor, { agentId: agent.id, systemComponent: 'agent-avatar-image' }))
        : null
      if (picture && copied) {
        await prisma.agent.updateMany({
          data: picture.own ? { ...copied, avatarOrigin: 'uploaded' } : stockAvatarFields(copied, picture.stock),
          where: { avatarAttachmentId: null, deletedAt: null, id: agent.id, organizationId },
        })
        given = true
      }
    } catch (error) {
      deps.avatarGeneration?.onFailure?.(error)
    }
    if (!given) toDraw.push(agent)
  }
  await drawPackagePortraits(prisma, deps, actor, toDraw, teamId)
}
