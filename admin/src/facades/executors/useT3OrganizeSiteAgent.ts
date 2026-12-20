import type { RefObject } from 'react'
import { isSiteAgentVisible, type SiteAgentCapabilityDefinition } from '@nessie/site-agent-browser'
import { isT3GroupAction, T3ThreadOrganizeSchema } from '@nessie/schemas'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { useSiteAgentCapabilities } from '../../hooks/useSiteAgentCapabilities'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { useT3OrganizeMutation } from './t3-organize'

/** The private computer list has no page-tool registration. A mounted ticket
 * log exposes actions for its one displayed session, with the same REST grant.
 */
export function useT3OrganizeSiteAgent(root: RefObject<HTMLElement | null>, sessionId: string | null, taskId?: string) {
  const context = useTeamContentContext()
  const mutation = useT3OrganizeMutation()
  const definitions: SiteAgentCapabilityDefinition[] = sessionId ? (['organize', 'group'] as const).map(kind => ({
    name: 'dev_thread_' + kind,
    description: kind === 'group' ? 'Group the coding session shown in this ticket log.'
      : 'Organize the coding session shown in this ticket log.',
    annotations: { readOnlyHint: false, consequentialHint: true, untrustedContentHint: true },
    inputSchema: zodToJsonSchema(T3ThreadOrganizeSchema, { $refStrategy: 'none' }),
    execute: async (raw, { signal }) => {
      const value = T3ThreadOrganizeSchema.safeParse(raw)
      if (!value.success || isT3GroupAction(value.data.action) !== (kind === 'group')) return { code: 'invalid_arguments' }
      const element = root.current
      const current = () => !signal.aborted && isCurrentTeamContent(context) && element === root.current
        && element?.isConnected && isSiteAgentVisible(element) && !element.closest('[data-nessie-private], [inert]')
      if (!current()) return { code: 'page_target_unavailable' }
      const result = await mutation.mutateAsync({ target: { sessionId, taskId }, input: value.data })
      return current() ? result.ok ? { ok: true } : result : { code: 'page_retired' }
    },
  })) : []
  useSiteAgentCapabilities(root, definitions, JSON.stringify([context.generation, taskId, sessionId]))
}
