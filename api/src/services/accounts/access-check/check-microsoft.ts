import type { Prisma, PrismaClient } from '@prisma/client'
import {
  MicrosoftCapabilityIdSchema,
  type AccessCheckStep,
  type AccountRecord,
  type AuthorizedActionContext,
  type MicrosoftCapabilityId,
} from '@nessie/schemas'
import { MICROSOFT_CAPABILITIES, usableMicrosoftCapabilities } from '@nessie/schemas/microsoft-capabilities'
import { MICROSOFT_TOOL_DEFINITIONS } from '@nessie/runtime'
import { CommsCredentialCoordinatorError, selectUserMicrosoftConnection } from '@nessie/team-admin'

import { microsoftToolsState } from '../account-grants-read.js'
import type { AccountViewer } from '../account-sources.js'
import {
  accountHref,
  accountStep,
  agentToolsHref,
  fail,
  pass,
  placementStep,
  skip,
  warn,
  type CheckAgent,
  type CheckContext,
} from './check-context.js'
import { policyStep } from './check-policy.js'

/**
 * A Microsoft account acts for the person asking, in that person's own
 * conversations (docs/standards/microsoft-365.md). The same steps as Google's:
 * the catalog against what Microsoft granted and what is blocked here, the
 * requester rule, the agent's own tools, and `selectUserMicrosoftConnection` —
 * the selection a tool call makes — for the person the run would act as. Every
 * write is approved per call, so there is no standing send step.
 */

const strings = (value: Prisma.JsonValue): string[] =>
  Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []

const SELECTION_REFUSAL: Record<string, string> = {
  AMBIGUOUS_ACCOUNT: 'More than one of your Microsoft accounts could answer, so the agent has to be told which.',
  CAPABILITY_BLOCKED: 'You blocked that here, so it is refused even though Microsoft allows it.',
  CONNECTION_NOT_FOUND: 'The person asking has no Microsoft account connected that could answer.',
  NEEDS_REAUTHORIZATION: 'Microsoft needs you to sign in again before it answers.',
  SCOPE_MISSING: 'Microsoft has not granted what it needs.',
}

export const checkMicrosoft = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  actor: AuthorizedActionContext,
  input: { account: AccountRecord; agent: CheckAgent; connectionId: string; context: CheckContext },
): Promise<AccessCheckStep[]> => {
  const { account, agent, connectionId, context } = input
  const row = await prisma.commsConnection.findFirstOrThrow({
    select: { disabledCapabilities: true, grantedScopes: true },
    where: {
      id: connectionId, organizationId: viewer.organizationId, ownerUserId: viewer.userId, teamId: viewer.teamId,
    },
  })
  const disabled = strings(row.disabledCapabilities).flatMap((entry) => {
    const parsed = MicrosoftCapabilityIdSchema.safeParse(entry)
    return parsed.success ? [parsed.data] : []
  })
  // Mail import is not an agent's reach; what agents may use is everything else.
  const usable: MicrosoftCapabilityId[] = usableMicrosoftCapabilities(strings(row.grantedScopes), disabled)
    .filter((id) => id !== 'mail.read')
  const steps: AccessCheckStep[] = [accountStep(account, true)]

  const labels = MICROSOFT_CAPABILITIES.filter((capability) => usable.includes(capability.id))
    .map((capability) => capability.label.toLowerCase())
  steps.push(usable.length > 0
    ? pass('provider', 'Provider permits it', 'capabilities_granted', `Microsoft allows: ${labels.join(', ')}.`)
    : fail('provider', 'Provider permits it', 'nothing_granted', 'Microsoft has granted nothing an agent can use.',
      { code: 'grant_capability', href: accountHref(account), label: 'Choose what Microsoft may allow' }))

  steps.push(pass('agent', 'Agent allowed', 'requester_rule',
    `Any agent you talk to may use your Microsoft account in your own conversations, ${agent.name} included.`))

  steps.push(microsoftToolsState(agent) === 'on'
    ? pass('tools', 'Agent’s own tools', 'microsoft_tools_on', `${agent.name}’s Microsoft 365 tools are on.`)
    : fail('tools', 'Agent’s own tools', 'microsoft_tools_off', `${agent.name}’s Microsoft 365 tools are off.`,
      viewer.isOrganizationAdmin
        ? { code: 'turn_on_tools', href: agentToolsHref(agent.id), label: 'Turn on its Microsoft 365 tools' }
        : { code: 'ask_owner', href: null, label: 'Ask an organisation owner to turn them on' }))

  const placement = placementStep(agent, context)
  const capability: MicrosoftCapabilityId | undefined = usable[0]
  if (placement) {
    steps.push(placement)
  } else if (!context.effectiveUserId) {
    steps.push(fail('context', 'Asked from here', 'nobody_asking',
      'Nobody is asking, so no one’s Microsoft account is reached.', null))
  } else if (!capability) {
    steps.push(skip('context', 'Asked from here', 'after_earlier_steps', 'Checked once Microsoft allows something.'))
  } else {
    try {
      const selected = await selectUserMicrosoftConnection(prisma, {
        capabilityId: capability,
        organizationId: viewer.organizationId,
        teamId: viewer.teamId,
        userId: context.effectiveUserId,
      })
      steps.push(selected.id === connectionId
        ? pass('context', 'Asked from here', 'this_account',
          'You are asking, so this account answers. What it reads from it is shown only to you.')
        : warn('context', 'Asked from here', 'another_account',
          'Your requests here use another of your Microsoft accounts.'))
    } catch (error) {
      if (!(error instanceof CommsCredentialCoordinatorError)) throw error
      const sentence = SELECTION_REFUSAL[error.code] ?? 'This account cannot answer here.'
      steps.push(error.code === 'AMBIGUOUS_ACCOUNT'
        ? warn('context', 'Asked from here', 'ambiguous_account', sentence)
        : fail('context', 'Asked from here', error.code.toLowerCase(), sentence,
          { code: 'reconnect', href: accountHref(account), label: 'Open the account' }))
    }
  }

  // Calendar changes follow the calendar tools' own rules (docs/standards/microsoft-calendar.md);
  // every other Microsoft 365 write is approved call by call.
  const writes = usable.some((id) => {
    const entry = MICROSOFT_CAPABILITIES.find((capability) => capability.id === id)
    return entry?.risk !== 'read' && entry?.product !== 'outlook-calendar'
  })
  const readTool = MICROSOFT_TOOL_DEFINITIONS.find((tool) =>
    tool.safe && tool.microsoftCapability !== undefined && usable.includes(tool.microsoftCapability))
  steps.push(await policyStep(prisma, actor, {
    agent,
    context,
    readToolId: readTool?.id ?? 'calendar_events_list',
    send: writes ? { outcome: 'warn', sentence: 'Each message and workbook change waits for your approval.' } : null,
  }))
  return steps
}
