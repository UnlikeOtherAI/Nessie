import type { PrismaClient } from '@prisma/client'
import { resolveAgentMailboxAuthority, type MailboxViewer, type UoaAssuranceResolver } from '@nessie/runtime'
import { mailboxLabelFromName, previewPersonalAssistantLocalPart } from '@nessie/team-admin'
import { validateLocalPart, buildAddress } from '@nessie/agent-mail'
import type { UoaIdentityDirectory } from './uoa-identity-directory.js'
import { channelInTeamWhere } from '@nessie/db'
import { resolveUoaMailboxTeamAddress } from './uoa-mailbox-address.js'

/** Read mutable UOA labels/profile; retain only mail-routing assignment when allocated. */
export type AgentMailboxAddressDeps = { identityDirectory?: UoaIdentityDirectory;
  assuranceResolver?: UoaAssuranceResolver;
  resolveTeamAddress?: typeof resolveUoaMailboxTeamAddress }
type MailboxAuthority = Awaited<ReturnType<typeof resolveAgentMailboxAuthority>>
export type AgentMailboxAddressProposal = MailboxAuthority & (
  | { kind: 'ready'; proposedAddress: string; domain: string; localPart: string; displayName: string;
    personalAssignment?: { principalRef: string; baseLabel: string } }
  | { kind: 'unavailable'; proposedAddress: null; domain: string | null; reason: string }
)
export const proposeAgentMailbox = async (
  prisma: PrismaClient, input: MailboxViewer & { baseDomain: string; localPart?: string },
  deps: AgentMailboxAddressDeps = {},
): Promise<AgentMailboxAddressProposal | null> => {
  const authority = await resolveAgentMailboxAuthority(prisma, input)
  if (!authority.canRead || !input.teamId) return null
  const unavailable = (reason: string, domain: string | null = null): AgentMailboxAddressProposal => ({
    ...authority, kind: 'unavailable', proposedAddress: null, domain, reason,
  })
  const agent = await prisma.agent.findUniqueOrThrow({ where: { id: input.agentId },
    select: { name: true, agentKind: true, executionMode: true } })
  if (agent.executionMode === 'external_mcp' && !await prisma.channel.count({ where: {
    organizationId: input.organizationId, deletedAt: null, archivedAt: null,
    systemChannelType: 'external_agent', type: 'dm', visibility: 'private',
    ...channelInTeamWhere(input.teamId), members: { some: { userId: input.userId } },
    agentBindings: { some: { agentId: input.agentId } },
  } })) return unavailable('Connect this agent’s external account in this team before enabling its email.')
  const team = await prisma.team.findFirst({ where: { id: input.teamId,
    project: { organizationId: input.organizationId } }, select: { externalTeamId: true,
      project: { select: { organization: { select: { externalOrgId: true } } } } } })
  const labels = team?.externalTeamId
    ? await (deps.resolveTeamAddress ?? resolveUoaMailboxTeamAddress)({ teamId: team.externalTeamId,
      organizationId: team.project.organization.externalOrgId, identity: input.uoaIdentity },
        { assuranceResolver: deps.assuranceResolver }) : null
  if (!labels) return unavailable('The team’s address labels are not available from UnlikeOtherAI.')
  const domain = `${labels.teamSlug}.${labels.orgSlug}.${input.baseDomain}`.toLowerCase()
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return unavailable('The team’s address labels are invalid.')
  }
  let localPart = mailboxLabelFromName(agent.name)
  let displayName = agent.name
  let personalAssignment: { principalRef: string; baseLabel: string } | undefined
  if (agent.agentKind === 'personal_assistant') {
    if (!input.uoaIdentity) return unavailable('A current identity is required.')
    if (!deps.identityDirectory) throw new Error('UOA_IDENTITY_DIRECTORY_REQUIRED')
    const people = await deps.identityDirectory.list({ externalOrgId: input.uoaIdentity.organizationId,
      identity: input.uoaIdentity, assuranceResolver: deps.assuranceResolver })
    const person = people.find((row) => row.uoaSub === input.uoaIdentity!.subject)
    if (!person?.displayName) return unavailable('Your name is not available from UnlikeOtherAI.')
    personalAssignment = { principalRef: input.uoaIdentity.subject,
      baseLabel: mailboxLabelFromName(person.displayName, '.') || input.localPart?.trim().toLowerCase() || '' }
    if (!personalAssignment.baseLabel) return unavailable('Your name needs a usable ASCII address label.', domain)
    localPart = await previewPersonalAssistantLocalPart(prisma, {
      ...personalAssignment, organizationId: input.organizationId,
    })
    const number = /\.(\d+)\.pa$/.exec(localPart)?.[1]
    displayName = `${person.displayName}.PA${number ? ` (${number})` : ''}`
  }
  if (!personalAssignment && input.localPart) localPart = input.localPart
  if (!validateLocalPart(localPart).ok) return unavailable('Choose an address label with letters and numbers.', domain)
  if (!personalAssignment) {
    const stem = localPart
    let suffix = 1
    while (await prisma.agentMailbox.count({ where: { address: buildAddress(localPart, domain) } })) {
      suffix += 1
      localPart = `${stem.slice(0, 59)}.${suffix}`
    }
  }
  const proposedAddress = buildAddress(localPart, domain)
  if (proposedAddress.length > 254) return unavailable('The address is too long.')
  return { ...authority, kind: 'ready', proposedAddress, domain, localPart, displayName, personalAssignment }
}
