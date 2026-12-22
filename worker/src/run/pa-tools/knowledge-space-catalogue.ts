import {
  canReadSpace,
  createNativeKnowledgeProvider,
  ensureProjectDocumentsSpace,
  ProjectDocumentsUnavailableError,
  type KnowledgeProvider,
  type KnowledgeSpaceRecord,
  type SpaceViewer,
} from '@nessie/knowledge'
import { Prisma } from '@prisma/client'

import { formatNessieResourceLink } from '../nessie-resource-link.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { ToolArgumentsError } from '../tool-util.js'
import { resolveEffectiveUserId } from './access.js'
import { emailReplyKnowledgeSpaceAllowed } from './knowledge-email-reply-scope.js'
import { websiteChatAnswerSpaceIds } from './knowledge-website-chat-scope.js'

const MAX_LIST_SPACES = 50

/**
 * A project's documents space is made when somebody first opens its Docs. An
 * agent answering a person in the project's room is as much a first reader:
 * without the space it finds only its own private documents, and files the
 * project's work where nobody else can read it.
 */
const ensureConversationProjectDocuments = async (context: BuiltinToolRuntimeContext): Promise<void> => {
  const userId = resolveEffectiveUserId(context)
  const { projectId } = context.channel
  if (!userId || !projectId) return
  const organizationId = String(context.channel.organizationId)
  const project = await context.prisma.project.findFirst({
    where: {
      id: projectId, organizationId, archivedAt: null, channelRoot: false, deletedAt: null,
      knowledgeSpaces: { none: {
        visibility: 'project', deletedAt: null, metadata: { path: ['projectDocuments'], equals: true },
      } },
    },
    select: { id: true },
  })
  if (!project) return
  try {
    await ensureProjectDocumentsSpace(context.prisma, { actorId: userId, organizationId, projectId })
  } catch (error) {
    // Deleted between the two reads: there is nothing left to file under.
    if (!(error instanceof ProjectDocumentsUnavailableError)) throw error
  }
}

/** Every project calls its space the same, so the project is what tells two of them apart. */
const projectNamesOf = async (
  context: BuiltinToolRuntimeContext, spaces: readonly KnowledgeSpaceRecord[],
): Promise<Map<string, string>> => {
  const ids = [...new Set(spaces.filter((space) => space.visibility === 'project').map((space) => space.projectId))]
  if (ids.length === 0) return new Map()
  const projects = await context.prisma.project.findMany({
    where: { id: { in: ids }, organizationId: String(context.channel.organizationId), channelRoot: false },
    select: { id: true, name: true },
  })
  return new Map(projects.map((project) => [project.id, project.name]))
}

/** `kb_list` with no arguments: the spaces this run can open. */
export const listKnowledgeSpaces = async (
  context: BuiltinToolRuntimeContext, viewer: SpaceViewer,
): Promise<ToolExecutionResult> => {
  const answer = (outputPreview: string): ToolExecutionResult =>
    ({ inputSummary: 'spaces', outputPreview, toolName: 'kb_list' })
  const organizationId = String(context.channel.organizationId)
  const provider = createNativeKnowledgeProvider(context.prisma)
  // Unlike the human UI, an agent has no separate My Docs pin. Its catalogue
  // must therefore include every space the effective principal can read,
  // including their own personal space.
  const scope = context.runContext?.emailTriggerReply?.scope
  if (scope && !scope.projectId) return answer('No additional project documents were reviewed.')
  // A website visitor's wake lists its channel's folders, and only the ones it may read.
  const fence = websiteChatAnswerSpaceIds(context)
  if (!fence && !scope) await ensureConversationProjectDocuments(context)
  const candidates = fence
    ? (await Promise.all(fence.map((id) => provider.getSpace(organizationId, id))))
      .filter((space): space is KnowledgeSpaceRecord => space !== null && canReadSpace(space, viewer))
    : (await provider.listSpaces({
      includePersonal: !scope,
      ...(scope ? { projectId: scope.projectId, excludeAgentOwned: true } : {}),
      limit: MAX_LIST_SPACES,
      organizationId,
      viewer,
    })).data
  const spaces = candidates.filter((space) => emailReplyKnowledgeSpaceAllowed(context, space))
  if (spaces.length === 0) return answer('No knowledge-base spaces are accessible to you.')

  const projectNames = await projectNamesOf(context, spaces)
  const projectOf = (space: KnowledgeSpaceRecord): string => {
    const name = space.visibility === 'project' ? projectNames.get(space.projectId) : undefined
    if (name === undefined) return ''
    return `, project=${JSON.stringify(name)}${space.projectId === context.channel.projectId ? ', this conversation’s project' : ''}`
  }
  // A catalogue says only which spaces the agent can reach; it does not put
  // their contents in context. Recording it can add a personal user scope
  // and withhold an ordinary shared-channel reply, so catalogue listing never
  // contributes provenance. The task-scoped page-list path remains recorded.
  return answer(spaces.map(
    (space, index) => `${index + 1}. ${formatNessieResourceLink({ kind: 'space', id: space.id, name: space.name })} `
      + `(spaceId=${space.id}, visibility=${space.visibility}${projectOf(space)})`,
  ).join('\n'))
}

/**
 * The space a new document goes to. A model that listed the spaces in an earlier
 * turn no longer has their ids and names one from memory, so an id that is not a
 * space is answered with the spaces there are: it writes again at once instead
 * of giving the document up.
 */
export const openDestinationSpace = async (
  context: BuiltinToolRuntimeContext,
  input: { provider: Pick<KnowledgeProvider, 'getSpace'>; spaceId: string | undefined; viewer: SpaceViewer },
): Promise<KnowledgeSpaceRecord> => {
  const { provider, spaceId, viewer } = input
  const space = spaceId
    ? await provider.getSpace(String(context.channel.organizationId), spaceId).catch((error: unknown) => {
        // A name where an id belongs: the database refuses to read it as one.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2023') return null
        throw error
      })
    : null
  if (space) return space
  const { outputPreview } = await listKnowledgeSpaces(context, viewer)
  throw new ToolArgumentsError(`${spaceId ? `Knowledge space not found: ${spaceId}.` : 'spaceId is required.'} `
    + `Nothing was saved. Write it again with the spaceId of one of these spaces:\n${outputPreview}`)
}
