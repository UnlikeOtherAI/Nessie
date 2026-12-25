import type { PrismaClient } from '@prisma/client'
import { WireframeAuthoringContextSchema, type RunExecuteJobPayload } from '@nessie/schemas'
import { WIREFRAME_DESIGNER_SLUG } from '@nessie/team-admin'
import type { PreparedCardCall } from './prepared-card-call.js'
import type { RunContext } from './types.js'

/** What the designer works with on each kind of document, loaded before it is asked anything. */
const TOOLS = {
  html: { read: 'html_file_read', load: ['html_file_read', 'html_file_edit'] },
  package: { read: 'wireframe_package_read', load: ['wireframe_package_read', 'wireframe_package_edit', 'skill_read'] },
} as const

export const isDesignerRun = (context: { agent: Pick<RunContext['agent'], 'systemManaged' | 'systemSlug'> }): boolean =>
  context.agent.systemManaged === true && context.agent.systemSlug === WIREFRAME_DESIGNER_SLUG

/**
 * A turn sent from the design studio names its document, so the platform reads
 * that document first and the designer's own first step can be the change.
 *
 * The read is an ordinary call of the tool: it is authorized, recorded and put
 * in the transcript like one the model made.
 */
export const openDesignTurn = async (
  prisma: Pick<PrismaClient, 'message'>,
  payload: Pick<RunExecuteJobPayload, 'messageId'>,
  context: { agent: Pick<RunContext['agent'], 'systemManaged' | 'systemSlug'> },
): Promise<{ pageId: string; read: PreparedCardCall; toolIds: readonly string[] } | null> => {
  if (!isDesignerRun(context)) return null
  const message = await prisma.message.findUnique({ where: { id: payload.messageId }, select: { metadata: true } })
  const metadata = message?.metadata
  const sent = WireframeAuthoringContextSchema.safeParse(
    metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata.wireframeContext : null)
  if (!sent.success) return null
  const tools = TOOLS[sent.data.kind ?? 'package']
  return {
    pageId: sent.data.pageId,
    read: { cardId: null, call: { arguments: { pageId: sent.data.pageId },
      toolCallId: `opening_${payload.messageId.replaceAll('-', '')}`, toolName: tools.read } },
    toolIds: tools.load,
  }
}
