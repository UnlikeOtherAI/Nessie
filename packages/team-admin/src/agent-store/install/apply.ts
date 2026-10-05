import { auditAgentStoreMutation } from '../audit.js'
import { Readable } from 'node:stream'

import type { Prisma, PrismaClient } from '@prisma/client'
import { ensureAgentDocsSpace, ensureCanonicalAgentCore, resolveAgentDocumentProjectId } from '@nessie/knowledge'
import { attributionFromActorContext, BUILTIN_TOOL_DEFINITIONS, type LedgerAttribution } from '@nessie/runtime'
import {
  AgentAvatarBackgroundColorSchema,
  AgentStoreDocumentRoleSchema,
  isAdminActor,
  mcpToolPolicyDefault,
  type AgentInstallBody,
  type AgentInstallResult,
  type AgentListingAppNeed,
  type AuthorizedActionContext,
  type ScheduledTriggerLaunchOrigin,
} from '@nessie/schemas'
import { z } from 'zod'

import { createAgentRecord } from '../../agent-create.js'
import { assertAgentModelSelection } from '../../agent-model-selection.js'
import { createAgentTodoTemplate } from '../../agent-todo-templates.js'
import { AgentToolPolicyError, assertGenericAgentToolPolicyInput } from '../../agent-tool-policy-core.js'
import { normalizeNextRunAt } from '../../trigger-core.js'
import { createAgentTrigger } from '../../trigger-create.js'
import { captureScheduledLaunchOrigin } from '../../trigger-launch-origin.js'
import { mayCreateAgentsInSelectedTeam, type AgentStoreDeps } from '../authority.js'
import { parseChecklistItemText, parseScheduleItemText } from '../checks/item-text.js'
import { AgentStoreError } from '../errors.js'
import { APP_TOOL_ROW_SELECT, appToolRowsWhere } from '../publish/agent-facts.js'
import type { AgentSnapshotConfig } from '../snapshot-config.js'
import { agentStoreViewerOf } from '../visibility.js'
import { loadListedVersion } from './plan.js'
import { removeUnfinishedAgentInstall } from './cleanup.js'

/**
 * Adding an agent from a listing (docs/plans/2026-10-05-agent-store/
 * 03-architecture.md → "Adding an agent: apply"). The new agent is the
 * installer's, in their selected team, on the model they chose, and starts
 * with nothing a listing could not carry: no conversation, no binding, no
 * grant, no connected account, its schedules paused (invariant 9).
 *
 * The agent is created through the one chokepoint and its two instruction
 * documents through the provisioner every new agent crosses, exactly as
 * `POST /api/agents` does; neither joins an outer transaction, so the steps
 * run in order and a failure after the agent exists deletes it again. The
 * install row is written last, with the listing's count. Failed setup hard
 * removes only this new agent's pages, home and staged files; provider writes
 * commit separately, so this is compensation rather than atomic provisioning.
 */

const choiceInvalid = (details: Record<string, string[]>): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_INSTALL_CHOICE_INVALID', 'Choose only what this listing offers.', details)

const installRefused = (reason: string): AgentStoreError =>
  new AgentStoreError('AGENT_STORE_INSTALL_REFUSED', 'You cannot add this agent here.', { reason })

const BUILTIN_BY_ID = new Map(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, tool]))

/** On only when the policy says `true` — an explicit grant or a project board tool. */
const builtinIsAllowMode = (toolId: string): boolean => {
  const tool = BUILTIN_BY_ID.get(toolId)
  return tool?.requiresExplicitGrant === true || tool?.projectDelegatedOnly === true
}

/**
 * The new agent's tool policy, from the installer's ticks: a ticked tool that
 * is off until granted is switched on; an unticked one on by default is
 * switched off; a connected app left unticked has its default-on tools
 * switched off by this organisation's registry ids. Anything the listing did
 * not offer, or a key only a grant may set, is refused.
 */
const buildToolPolicy = async (
  prisma: PrismaClient,
  place: { organizationId: string; teamId: string },
  config: AgentSnapshotConfig,
  apps: readonly AgentListingAppNeed[],
  body: AgentInstallBody,
): Promise<Record<string, boolean>> => {
  const offered = new Set(config.tools.map((tool) => tool.id))
  const connected = new Set(apps.filter((app) => app.state === 'connected').map((app) => app.catalogueKey))
  const tools = body.tools.filter((id) => !offered.has(id))
  const unavailable = body.apps.filter((key) => !connected.has(key))
  if (tools.length > 0 || unavailable.length > 0) throw choiceInvalid({ apps: unavailable, tools })
  const ticked = new Set(body.tools)
  const policy: Record<string, boolean> = {}
  for (const tool of config.tools) {
    if (ticked.has(tool.id) && builtinIsAllowMode(tool.id)) policy[tool.id] = true
    else if (!ticked.has(tool.id) && !builtinIsAllowMode(tool.id)) policy[tool.id] = false
  }
  const leftOff = [...connected].filter((key) => !body.apps.includes(key))
  if (leftOff.length > 0) {
    const rows = await prisma.toolRegistryEntry.findMany({
      select: APP_TOOL_ROW_SELECT,
      where: {
        AND: [appToolRowsWhere(place), { mcpInstance: { is: { catalogEntry: { is: { slug: { in: leftOff } } } } } }],
      },
    })
    for (const row of rows) {
      if (!mcpToolPolicyDefault(row.metadata, row.scopeKey).allowMode) policy[row.id] = false
    }
  }
  try {
    await assertGenericAgentToolPolicyInput(prisma, policy)
  } catch (error) {
    if (error instanceof AgentToolPolicyError) throw choiceInvalid({ tools: Object.keys(policy) })
    throw error
  }
  return policy
}

type InstallItem = {
  documentRole: string | null
  folder: string | null
  id: string
  kind: string
  preparedText: string
  structure: unknown
  title: string
}

const ScheduleStructureSchema = z.discriminatedUnion('type', [
  z.object({ cron: z.string().min(1), timezone: z.string().nullable(), type: z.literal('scheduled') }),
  z.object({ intervalMinutes: z.number().int().positive(), type: z.literal('interval') }),
])

type InstallContext = {
  actor: AuthorizedActionContext
  agent: { homeChannelId: string | null; id: string; name: string }
  attribution: LedgerAttribution
  deps: AgentStoreDeps
  place: { organizationId: string; teamId: string }
  prisma: PrismaClient
}

const markdownBody = (text: string): Readable =>
  Object.assign(Readable.from([Buffer.from(text, 'utf8')]), { truncated: false })

const fileNameOf = (title: string): string =>
  `${title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim().slice(0, 120) || 'Document'}.md`

/** Each document as a Markdown page of its own, in its folder, origin `import`, an empty basis, published. */
const writeDocuments = async (context: InstallContext, documents: readonly InstallItem[]): Promise<void> => {
  if (documents.length === 0) return
  const { actor, agent, deps, place, prisma } = context
  const userId = actor.actor.actorId
  const projectId = await resolveAgentDocumentProjectId(prisma, {
    agentId: agent.id, organizationId: place.organizationId, preferredProjectId: actor.tenant.projectId ?? null,
  })
  const home = await ensureAgentDocsSpace(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId: place.organizationId, projectId,
  })
  const scope = { organizationId: place.organizationId, projectId, spaceId: home.spaceId }
  const author = { authorId: userId, authorType: 'user' as const, createdBy: userId }
  const folders = new Map<string, string>()
  const folderFor = async (path: string | null): Promise<string | null> => {
    let parent: string | null = null
    let at = ''
    for (const name of path?.split('/').filter((part) => part.trim() !== '') ?? []) {
      at = at === '' ? name : `${at}/${name}`
      const known = folders.get(at)
      parent = known ?? (await deps.knowledge.createPage({
        ...scope, ...author, kind: 'folder', parentPageId: parent, title: name,
      })).id
      folders.set(at, parent)
    }
    return parent
  }
  for (const item of documents) {
    const parentPageId = await folderFor(item.folder)
    const stored = await deps.files.store({
      attribution: context.attribution,
      body: markdownBody(item.preparedText),
      filename: fileNameOf(item.title),
      mime: 'text/markdown; charset=utf-8',
      organizationId: place.organizationId,
      scope: { projectId, spaceId: home.spaceId, teamId: place.teamId },
      uploaderId: userId,
    })
    const page = await deps.knowledge.createPage({
      ...scope,
      ...author,
      attachmentId: stored.attachment.id,
      documentRole: AgentStoreDocumentRoleSchema.parse(item.documentRole),
      kind: 'file',
      origin: 'import',
      parentPageId,
      title: item.title,
      trust: 'unverified_import',
    }).catch(async (error: unknown) => {
      await deps.files.delete(stored.attachment.id, place.organizationId, context.attribution).catch(() => false)
      throw error
    })
    await deps.knowledge.publishPage({ actorUserId: userId, organizationId: place.organizationId, pageId: page.id })
  }
}

/** Each checklist as the team's active template, step keys assigned by the template writer. */
const writeChecklists = async (context: InstallContext, checklists: readonly InstallItem[]): Promise<void> => {
  for (const item of checklists) {
    const checklist = parseChecklistItemText(item.preparedText)
    if (!checklist) throw new Error('A published checklist no longer has its shape')
    await createAgentTodoTemplate(context.prisma, {
      agentId: context.agent.id,
      authorType: 'user',
      createdByUserId: context.actor.actor.actorId,
      description: checklist.description,
      name: checklist.name,
      organizationId: context.place.organizationId,
      principalUserId: null,
      proposedByRunId: null,
      status: 'active',
      steps: checklist.steps,
      teamId: context.place.teamId,
    })
  }
}

/**
 * Each schedule as a paused definition, run as the installer once somebody
 * switches it on. A private agent's goes to its home; a shared agent is in no
 * room yet, so its schedule waits with no room, and switching it on chooses
 * one (the trigger update route requires it).
 */
const writeSchedules = async (
  context: InstallContext,
  schedules: readonly InstallItem[],
  launchOrigin: ScheduledTriggerLaunchOrigin,
): Promise<void> => {
  const { actor, agent, prisma } = context
  const authorship = { authorUserId: actor.actor.actorId }
  for (const item of schedules) {
    const schedule = parseScheduleItemText(item.preparedText)
    const timing = ScheduleStructureSchema.safeParse(item.structure)
    if (!schedule || !timing.success) throw new Error('A published schedule no longer has its shape')
    const type = timing.data.type
    const config = timing.data.type === 'scheduled'
      ? {
        cron: timing.data.cron,
        prompt: schedule.prompt,
        ...(timing.data.timezone ? { timezone: timing.data.timezone } : {}),
      }
      : { interval_minutes: timing.data.intervalMinutes, prompt: schedule.prompt }
    if (agent.homeChannelId) {
      const created = await createAgentTrigger(prisma, agent.id, {
        config, enabled: false, name: schedule.name, targetChannelId: agent.homeChannelId, type,
      }, {
        ...authorship,
        ...(actor.actionContext.uoaIdentity ? { authorUoaIdentity: actor.actionContext.uoaIdentity } : {}),
        launchOrigin,
      })
      if (!created) throw new Error('A published schedule could not be set up')
      continue
    }
    const stamped = { ...config, ...authorship, createdByUserId: launchOrigin.userId, launchOrigin }
    const nextRunAt = normalizeNextRunAt({ config: stamped, type })
    if (!nextRunAt) throw new Error('A published schedule has no next run')
    await prisma.agentTrigger.create({
      data: {
        agentId: agent.id,
        config: stamped as Prisma.InputJsonValue,
        enabled: false,
        name: schedule.name,
        nextRunAt,
        status: 'paused',
        type,
      },
    })
  }
}

export type AgentInstalled = AgentInstallResult & {
  listingId: string
  versionId: string
  versionNumber: number
  written: { checklists: number; documents: number; schedules: number }
}

/** `POST /api/agent-store/listings/:slug/install` — sees it, and may create an agent here. */
export const installAgentListing = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  slug: string,
  body: AgentInstallBody,
): Promise<AgentInstalled> => {
  const { listing, version } = await loadListedVersion(prisma, actor, slug)
  if (!mayCreateAgentsInSelectedTeam(actor)) throw installRefused('cannot_create_agents')
  const viewer = agentStoreViewerOf(actor)
  const place = { organizationId: viewer.organizationId, teamId: viewer.teamId }
  const items = await prisma.agentListingItem.findMany({
    orderBy: { position: 'asc' },
    select: {
      documentRole: true, folder: true, id: true, kind: true, preparedText: true, structure: true, title: true,
    },
    where: { included: true, versionId: version.id },
  })
  const ofKind = (kind: string, wanted: boolean) => (wanted ? items.filter((item) => item.kind === kind) : [])
  const documents = ofKind('document', body.include.documents)
  const checklists = ofKind('checklist', body.include.checklists)
  const schedules = ofKind('schedule', body.include.schedules)
  const capture = captureScheduledLaunchOrigin({
    actorContext: actor, ledgerSigningConfigured: deps.ledgerSigningConfigured,
  })
  if (schedules.length > 0 && capture.kind !== 'captured') throw installRefused('schedules_need_a_signed_in_session')
  const apps = await deps.resolveAppNeeds(actor, version.config.apps)
  const toolPolicy = await buildToolPolicy(prisma, place, version.config, apps, body)
  const selection = await assertAgentModelSelection(prisma, {
    ...await deps.modelCatalogue(actor),
    actingUserId: actor.actor.actorId,
    model: body.model,
    modelSubscriptionId: body.modelSubscriptionId,
    organizationId: place.organizationId,
    ownerUserId: actor.actor.actorId,
    provider: body.provider,
    teamId: place.teamId,
  })
  const attribution = attributionFromActorContext(actor, { systemComponent: 'agent-store' })
  const stagedAttachments = new Set<string>()
  const trackedFiles: typeof deps.files = {
    ...deps.files,
    store: async (...args) => {
      const stored = await deps.files.store(...args)
      stagedAttachments.add(stored.attachment.id)
      return stored
    },
  }
  const picture = await copyListingPicture(prisma, deps, actor, listing.id, attribution)
  if (picture) stagedAttachments.add(picture)
  const color = AgentAvatarBackgroundColorSchema.safeParse(version.config.avatarBackgroundColor)
  const agent = await createAgentRecord(prisma, {
    ...(picture ? { avatarAttachmentId: picture } : {}),
    ...(color.success ? { avatarBackgroundColor: color.data } : {}),
    effort: version.config.effort,
    model: body.model,
    modelSubscriptionId: selection.modelSubscriptionId,
    name: body.name,
    organizationId: place.organizationId,
    ownerUserId: actor.actor.actorId,
    ...(actor.tenant.projectId ? { projectId: actor.tenant.projectId } : {}),
    provider: body.provider,
    role: version.role.trim() || 'assistant',
    speakingStyle: items.find((item) => item.kind === 'working_rules')?.preparedText ?? '',
    systemPrompt: items.find((item) => item.kind === 'identity')?.preparedText ?? '',
    teamId: place.teamId,
    // A wish: enabling to-dos keeps its owner-or-admin gate on this side, and
    // is dropped rather than refused for somebody who lacks it.
    todosEnabled: version.config.todosEnabled && isAdminActor(actor),
    toolPolicy,
    visibility: body.visibility,
    voiceName: version.config.voiceName,
  }).catch(async (error: unknown) => {
    if (picture) {
      try {
        await deps.files.delete(picture, place.organizationId, attribution)
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'Agent creation failed and its staged picture could not be removed')
      }
    }
    throw error
  })
  const context: InstallContext = {
    actor,
    agent: { homeChannelId: agent.homeChannelId ?? null, id: agent.id, name: agent.name },
    attribution,
    deps: { ...deps, files: trackedFiles },
    place,
    prisma,
  }
  try {
    await ensureCanonicalAgentCore(prisma, deps.knowledge, trackedFiles, {
      agentId: agent.id,
      attribution,
      authorId: actor.actor.actorId,
      authorType: 'user',
      organizationId: place.organizationId,
      provisionOnly: true,
      origin: 'import',
      trust: 'unverified_import',
      uploaderId: actor.actor.actorId,
    })
    await writeDocuments(context, documents)
    await writeChecklists(context, checklists)
    if (capture.kind === 'captured') await writeSchedules(context, schedules, capture.launchOrigin)
    await prisma.$transaction(async (tx) => {
      await tx.agentListingInstall.create({
        data: {
          agentId: agent.id,
          installedByUserId: actor.actor.actorId,
          includeLearned: body.include.learned,
          listingId: listing.id,
          organizationId: place.organizationId,
          teamId: place.teamId,
          versionId: version.id,
        },
      })
      await tx.agentListing.update({ data: { installCount: { increment: 1 } }, where: { id: listing.id } })
      await auditAgentStoreMutation(tx, actor, 'agent_listing.installed', listing.id, {
        agentId: agent.id, versionId: version.id, versionNumber: version.number,
        written: { checklists: checklists.length, documents: documents.length, schedules: schedules.length },
      })
      await auditAgentStoreMutation(tx, actor, 'agent.created', agent.id, {
        listingId: listing.id, ownerUserId: actor.actor.actorId, versionId: version.id,
      })
    })
  } catch (error) {
    try {
      await removeUnfinishedAgentInstall(prisma, trackedFiles, {
        agentId: agent.id, attachmentIds: [...stagedAttachments], attribution,
        homeChannelId: agent.homeChannelId ?? null, ...place,
      })
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Agent setup failed and its cleanup also failed')
    }
    throw error
  }
  return {
    agentId: agent.id,
    listingId: listing.id,
    name: agent.name,
    versionId: version.id,
    versionNumber: version.number,
    written: { checklists: checklists.length, documents: documents.length, schedules: schedules.length },
  }
}

/**
 * The listing's picture, copied into the installing team's storage: a new
 * attachment the new agent owns, never the listing's own. The listing's copy
 * lives in the publishing organisation, which `FileService.copy` will not
 * cross, so the bytes are read under the listing's visibility (already
 * checked) and stored here through the same chokepoint.
 */
const copyListingPicture = async (
  prisma: PrismaClient,
  deps: AgentStoreDeps,
  actor: AuthorizedActionContext,
  listingId: string,
  attribution: LedgerAttribution,
): Promise<string | null> => {
  const listing = await prisma.agentListing.findUnique({
    select: { avatarAttachment: { select: { id: true, organizationId: true } } },
    where: { id: listingId },
  })
  const source = listing?.avatarAttachment
  if (!source) return null
  const opened = await deps.files.openStream(source.id, source.organizationId)
  if (!opened) return null
  const stored = await deps.files.store({
    attribution,
    body: opened.stream,
    filename: 'agent-picture',
    mime: opened.attachment.mime,
    organizationId: actor.tenant.organizationId,
    scope: { teamId: agentStoreViewerOf(actor).teamId },
    uploaderId: actor.actor.actorId,
  })
  return stored.attachment.id
}
