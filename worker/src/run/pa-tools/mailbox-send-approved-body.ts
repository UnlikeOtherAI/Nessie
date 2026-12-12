import type { SignedOutgoingMail } from '@nessie/team-admin'
import { hasEmailBodyMedia } from '@nessie/team-admin/email-media'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { hashJsonValue } from '../tool-util.js'

/** Keep the approved HTML bound to the exact arguments whose proof dispatch consumed. */
export const assertApprovedMailboxBody = async (context: BuiltinToolRuntimeContext,
  args: Record<string, unknown>, signed: SignedOutgoingMail): Promise<void> => {
  const proof = context.actorContext.approval
  if (!proof?.approvalId || !proof.approvalProof || typeof args.text !== 'string' || !hasEmailBodyMedia(args.text)) return
  const approval = await context.prisma.approvalRequest.findFirst({ where: {
    id: proof.approvalId, continuationToken: proof.approvalProof,
    organizationId: context.channel.organizationId, agentId: context.agentId,
    toolName: 'mailbox_send', argsHash: hashJsonValue(args), proofConsumedAt: { not: null },
  }, select: { resumeState: true } })
  const frozen = (approval?.resumeState as { signedMail?: unknown } | null)?.signedMail
  if (!frozen || hashJsonValue(frozen) !== hashJsonValue(signed)) {
    throw new Error('Not sent. The approved email changed. Ask the person to review it again.')
  }
}
