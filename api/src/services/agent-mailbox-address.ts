import type { PrismaClient } from '@prisma/client'
import { resolveAgentMailboxAuthority, type MailboxViewer } from '@nessie/runtime'
import { resolveUoaTeamAddress, mailboxLabelFromName, previewPersonalAssistantLocalPart } from '@nessie/team-admin'
import { validateLocalPart, buildAddress } from '@nessie/agent-mail'
import { uoaIdentityDirectory } from './uoa-identity-directory.js'
import { channelInTeamWhere } from '@nessie/db'

/** Read mutable UOA labels/profile; retain only mail-routing assignment when allocated. */
export type AgentMailboxAddressDeps = { resolveTeamAddress?: typeof resolveUoaTeamAddress }
export const proposeAgentMailbox = async (
  prisma: PrismaClient, input: MailboxViewer & { baseDomain: string; localPart?: string },
  deps: AgentMailboxAddressDeps = {},
) => {
  const authority = await resolveAgentMailboxAuthority(prisma, input)
  if (!authority.canRead || !input.teamId) return null
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: input.agentId },
    select: { name: true, agentKind: true, executionMode: true } })
  if (agent.executionMode === 'external_mcp' && !await prisma.channel.count({ where: {
    organizationId: input.organizationId, deletedAt: null, archivedAt: null,
    systemChannelType: 'external_agent', type: 'dm', visibility: 'private',
    ...channelInTeamWhere(input.teamId), members: { some: { userId: input.userId } },
    agentBindings: { some: { agentId: input.agentId } },
  } })) return { ...authority, proposedAddress: null,
    reason: 'Connect this agent’s external account in this team before enabling its email.' }
  const team = await prisma.team.findFirst({ where: { id: input.teamId,
    project: { organizationId: input.organizationId } }, select: { externalTeamId: true } })
  const labels = team?.externalTeamId
    ? await (deps.resolveTeamAddress ?? resolveUoaTeamAddress)({ teamId: team.externalTeamId }) : null
  if (!labels) return { ...authority, proposedAddress: null,
    reason: 'The team’s address labels are not available from UnlikeOtherAI.' }
  const domain = `${labels.teamSlug}.${labels.orgSlug}.${input.baseDomain}`.toLowerCase()
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return { ...authority, proposedAddress: null, reason: 'The team’s address labels are invalid.' }
  }
  let localPart = mailboxLabelFromName(agent.name)
  let displayName = agent.name
  let personalAssignment: { principalRef: string; baseLabel: string } | undefined
  if (agent.agentKind === 'personal_assistant') {
    if (!input.uoaIdentity) return { ...authority, proposedAddress: null, reason: 'A current identity is required.' }
    const people = await uoaIdentityDirectory.list({ externalOrgId: input.uoaIdentity.organizationId,
      identity: input.uoaIdentity })
    const person = people.find((row) => row.uoaSub === input.uoaIdentity!.subject)
    if (!person?.displayName) return { ...authority, proposedAddress: null, reason: 'Your name is not available from UnlikeOtherAI.' }
    personalAssignment = { principalRef: input.uoaIdentity.subject,
      baseLabel: mailboxLabelFromName(person.displayName, '.') || input.localPart?.trim().toLowerCase() || '' }
    if (!personalAssignment.baseLabel) return { ...authority, proposedAddress: null, domain,
      reason: 'Your name needs a usable ASCII address label.' }
    localPart = await previewPersonalAssistantLocalPart(prisma, {
      ...personalAssignment, organizationId: input.organizationId,
    })
    const number = /\.(\d+)\.pa$/.exec(localPart)?.[1]
    displayName = `${person.displayName}.PA${number ? ` (${number})` : ''}`
  }
  if (!personalAssignment && input.localPart) localPart = input.localPart
  if (!validateLocalPart(localPart).ok) return { ...authority, proposedAddress: null, domain,
    reason: 'Choose an address label with letters and numbers.' }
  if (!personalAssignment) {
    const stem = localPart
    let suffix = 1
    while (await prisma.agentMailbox.count({ where: { address: buildAddress(localPart, domain) } })) {
      suffix += 1
      localPart = `${stem.slice(0, 59)}.${suffix}`
    }
  }
  const proposedAddress = buildAddress(localPart, domain)
  if (proposedAddress.length > 254) return { ...authority, proposedAddress: null, reason: 'The address is too long.' }
  return { ...authority, proposedAddress, domain, localPart, displayName, personalAssignment }
}
