import { recordPrivateMailRead } from './mail-presentation-access.js'
import { sendDraftForUser } from '@nessie/team-admin'
import { z } from 'zod'

import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import {
  explainGoogleFailure,
  resolveGoogleActingUserId,
} from './google-access.js'
import { resolveRunTeamId } from './access.js'
import { mailPresentationReference } from './mail-presentation-reference.js'
import { hasConsumedGmailSendApproval } from '../execute/gmail-send-approval.js'

/** Every agent Gmail send requires the consumed exact human receipt. */
const SendSchema = z.object({
  connectionId: z.string().uuid().optional(),
  draftId: z.string().uuid(),
  expectedFingerprint: z.string().min(1).optional(),
}).strict()

export const runGmailDraftSendTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = SendSchema.parse(input)
  const userId = resolveGoogleActingUserId(context)

  const draft = await context.prisma.gmailDraftAction.findFirst({
    where: {
      id: args.draftId,
      organizationId: context.channel.organizationId,
      ownerUserId: userId,
    },
    select: { id: true, connectionId: true, ownerUserId: true, state: true },
  })
  if (!draft) {
    throw new Error('I cannot find that draft.')
  }
  recordPrivateMailRead(context, draft.ownerUserId)

  const authorizeAgentSend = () => hasConsumedGmailSendApproval(context, args, userId)
  if (!await authorizeAgentSend()) {
    throw new Error('I need approval before sending that. Open the draft in Mail and use its Send button.')
  }
  if (args.connectionId !== draft.connectionId) {
    throw new Error('This approval is not bound to this Gmail connection.')
  }
  const encryptionSecret = context.atRestEncryptionKeyRing
  if (!encryptionSecret) {
    throw new Error('Gmail sending is unavailable because the at-rest encryption key ring is not configured.')
  }

  try {
    const result = await sendDraftForUser(
      context.prisma,
      {
        organizationId: context.channel.organizationId,
        teamId: resolveRunTeamId(context),
        userId,
        draftActionId: args.draftId,
        gmailAgentId: context.agentId,
        ...(args.expectedFingerprint ? { expectedFingerprint: args.expectedFingerprint } : {}),
        authorizeAgentSend,
      },
      { encryptionSecret },
    )
    return {
      inputSummary: `draftId=${args.draftId}`,
      outputPreview: JSON.stringify(
        result.status === 'held'
          ? {
              mailPresentation: mailPresentationReference({
                accountId: draft.connectionId,
                mode: 'account',
                source: 'gmail',
              }),
              status: 'sending',
              undoUntil: result.sendAfter.toISOString(),
              note: 'Sending shortly; Mail shows an Undo button until then.',
            }
          : {
              mailPresentation: mailPresentationReference({
                accountId: draft.connectionId,
                mode: 'account',
                source: 'gmail',
              }),
              messageId: result.sentMessageId,
              status: 'sent',
            },
      ),
      toolName: 'gmail_draft_send',
    }
  } catch (error) {
    return explainGoogleFailure(context, 'gmail.compose', userId, error)
  }
}
