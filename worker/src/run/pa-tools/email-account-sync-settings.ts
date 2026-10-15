import { isAdminRole, SetMailSyncSettingsSchema } from '@nessie/schemas'
import { mailSyncSettings } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { resolveLiveActingMember } from './access.js'

export const runEmailAccountSyncSettingsTool = async (
  context: BuiltinToolRuntimeContext, args: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const member = await resolveLiveActingMember(context)
  const kind = args.accountKind === 'mailbox' ? 'mailbox' : 'comms'
  const id = String(args.accountId)
  const write = args.pollIntervalMinutes === undefined ? undefined : SetMailSyncSettingsSchema.parse({
    pollIntervalMinutes: args.pollIntervalMinutes,
  })
  const result = await mailSyncSettings(context.prisma, { organizationId: member.organizationId,
    teamId: member.teamId, userId: member.userId, isManager: isAdminRole(member.role) },
  { id, kind }, write, member.actorContext)
  if (!result || typeof result === 'string') throw new Error(result === 'forbidden'
    ? 'Only the current email account owner or team manager can change its recovery interval.'
    : 'That email account is not available in this team.')
  const shared = kind === 'mailbox' && await context.prisma.mailboxConnection.findFirst({ where: {
    id, organizationId: member.organizationId, teamId: member.teamId, ownerUserId: null,
  }, select: { id: true } })
  return { toolName: 'email_account_sync_settings', inputSummary: `accountKind=${String(args.accountKind)} accountId=${id}`,
    outputPreview: JSON.stringify({ ...result,
      effectivePollIntervalMinutes: result.pollIntervalMinutes ?? result.defaultPollIntervalMinutes,
      settingsUrl: `${shared && isAdminRole(member.role) ? '/admin/email-addresses' : '/settings/accounts'}/${kind}:${id}` }) }
}
