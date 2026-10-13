import { MailAutomationSettingsInputSchema, isAdminRole } from '@nessie/schemas'
import { mailAutomationSettings } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveActingMember } from './access.js'
import { resolveWorkerAtRestKeyRing } from '../../at-rest-key-ring.js'

/** The requesting person's live authority and one shared UI/tool settings service. */
export const runEmailAccountActionsTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>, write: boolean,
): Promise<ToolExecutionResult> => {
  const member = await resolveActingMember(context)
  const kind = args.accountKind === 'mailbox' ? 'mailbox' : 'comms'
  const id = String(args.accountId)
  const result = await mailAutomationSettings({ prisma: context.prisma,
    encryptionKeyRing: resolveWorkerAtRestKeyRing() },
    { organizationId: member.organizationId, teamId: member.teamId, userId: member.userId,
      isManager: isAdminRole(member.role) }, member.actorContext, { id, kind },
    write ? MailAutomationSettingsInputSchema.parse(args.settings) : undefined)
  if (!result || typeof result === 'string') throw new Error(result === 'invalid'
    ? 'Choose exact provider folders and agents that currently have mailbox access and reading tools.'
    : 'That email account is not available to manage in this team.')
  const shared = kind === 'mailbox' && await context.prisma.mailboxConnection.findFirst({ where: {
    id, organizationId: member.organizationId, teamId: member.teamId, ownerUserId: null,
  }, select: { id: true } })
  const settingsUrl = `${shared && isAdminRole(member.role)
    ? '/admin/email-addresses' : '/settings/accounts'}/${kind}:${id}`
  return { toolName: write ? 'email_account_actions_set' : 'email_account_actions_read',
    inputSummary: `accountKind=${String(args.accountKind)} accountId=${id}`,
    outputPreview: JSON.stringify({ ...result, settingsUrl }) }
}
