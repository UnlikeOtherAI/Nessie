import { isManagedIntegrationInstance } from '@nessie/mcp-manage'
import { isSelectedTeam } from '@nessie/db'
import { type AgentCardSecretDestination, type AgentCardSpec } from '@nessie/schemas'

import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveRunTeamId } from './access.js'

export type ValidatedCardSecretDestination = {
  key: string
  destination: AgentCardSecretDestination
  /** Human wording the presenter shows instead of an instance id. */
  label: string
}

/**
 * A card's secret fields are checked when the card is **posted**, not when
 * somebody presses it. A card that offers to store a credential somewhere it
 * can never go should not be shown to anybody: the person would type a real
 * secret into it and only then be refused.
 *
 * This is deliberately not an authorization check on the presser — that
 * belongs at the press, where the presser is known, and mirrors the
 * instance-secret route exactly.
 */
export const assertCardSecretDestinations = async (
  context: BuiltinToolRuntimeContext,
  spec: AgentCardSpec,
): Promise<ValidatedCardSecretDestination[]> => {
  const secretBlocks = spec.blocks.flatMap((block) => (block.type === 'secret' ? [block] : []))
  if (secretBlocks.length === 0) return []

  const validated: ValidatedCardSecretDestination[] = []
  for (const block of secretBlocks) {
    // The vault destination names no row to check at post time: the scope is
    // authorized against the presser at the press, where the presser is known,
    // and the name is already constrained by the spec schema.
    if (block.destination.kind === 'vault_secret') {
      validated.push({
        destination: block.destination,
        key: block.key,
        label: block.destination.scopeType === 'personal'
          ? `your Secrets, as ${block.destination.name}`
          : `this ${block.destination.scopeType}'s Secrets, as ${block.destination.name}`,
      })
      continue
    }
    if (block.destination.kind === 'dashboard_source_credential') {
      const teamId = resolveRunTeamId(context)
      if (!isSelectedTeam(teamId)) throw new Error('A dashboard source credential requires the selected team.')
      const source = await context.prisma.dashboardDataSource.findFirst({
        select: { id: true, name: true },
        where: {
          archivedAt: null,
          id: block.destination.sourceId,
          organizationId: context.channel.organizationId,
          teamId,
        },
      })
      if (!source) {
        throw new Error(
          `Field "${block.key}" points at a dashboard source that does not exist here. `
          + 'Create the source before asking for its credential.',
        )
      }
      validated.push({
        destination: block.destination,
        key: block.key,
        label: `the ${source.name} dashboard source`,
      })
      continue
    }

    // A page password names a browser and an origin, which only the worker may
    // read off the page (`browser_secret_request`). A card a model wrote can
    // never name them, so `card_post` refuses the destination outright.
    if (block.destination.kind === 'browser_field') {
      throw new Error(
        `Field "${block.key}" asks for a password for a page, which only browser_secret_request can ask for: `
        + 'call it with the password field\'s ref from browser_control tab.snapshot.',
      )
    }

    if (block.destination.kind === 'browserbase_connection') {
      // The connection is authorized against the person who presses, not the
      // agent posting the card. The API mirrors the Settings route at press
      // time; this post-time check only gives the form a truthful destination
      // label and preserves the closed secret-block vocabulary.
      const scope = block.destination.scope
      validated.push({
        destination: block.destination,
        key: block.key,
        label: scope === 'user'
          ? 'your Browserbase account'
          : scope === 'team'
            ? 'the team Browserbase account'
            : 'the organisation Browserbase account',
      })
      continue
    }

    const instance = await context.prisma.mcpServerInstance.findFirst({
      select: {
        catalogEntry: { select: { displayName: true } },
        id: true,
        organizationId: true,
      },
      where: {
        id: block.destination.instanceId,
        organizationId: context.channel.organizationId,
      },
    })
    if (!instance) {
      throw new Error(
        `Field "${block.key}" points at a connector that does not exist here. `
        + 'Use connector_list to find the instance id.',
      )
    }
    // An integration owns its own credential lifecycle; a card must not be a
    // side door around `MCP_INSTANCE_MANAGED_BY_INTEGRATION`.
    if (
      await isManagedIntegrationInstance(
        context.prisma,
        context.channel.organizationId,
        instance.id,
      )
    ) {
      throw new Error(
        `Field "${block.key}" points at an integration-managed connector, whose credentials `
        + 'are owned by its product.',
      )
    }
    validated.push({
      destination: block.destination,
      key: block.key,
      label: instance.catalogEntry?.displayName ?? 'the connector',
    })
  }
  return validated
}
