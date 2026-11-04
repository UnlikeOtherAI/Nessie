import { publishCollabPresenceLeave, type KnowledgePresenceDeps } from '@nessie/knowledge'

/**
 * Every page a run announced itself on, so the run's end takes it off them.
 *
 * Closure state of one run execution, built beside the run's document stream
 * and settled where that stream closes (completion, failure, the job's final
 * disposition). Without it a finished agent would linger on a page for the
 * 30 s peer expiry; with it the tile goes as the run ends. Remembering is
 * per `(resourceId, clientId)`: one client per run, one entry per page.
 *
 * docs/standards/collaboration-presence.md
 */
export type AgentPresenceEntry = {
  organizationId: string
  resourceId: string
  clientId: string
  /** `agent:<id>`: whose client the leave removes. */
  participantKey: string
}

export type AgentPresenceRegistry = {
  remember: (entry: AgentPresenceEntry) => void
  forget: (entry: AgentPresenceEntry) => void
  /** Publish one `leave` per remembered page and forget them all. Idempotent and never throws. */
  leaveAll: () => Promise<void>
}

const keyOf = (entry: AgentPresenceEntry): string => `${entry.resourceId}:${entry.clientId}`

export const createAgentPresenceRegistry = (deps: KnowledgePresenceDeps): AgentPresenceRegistry => {
  const entries = new Map<string, AgentPresenceEntry>()
  return {
    remember: (entry) => { entries.set(keyOf(entry), entry) },
    forget: (entry) => { entries.delete(keyOf(entry)) },
    leaveAll: async () => {
      const leaving = [...entries.values()]
      entries.clear()
      await Promise.all(leaving.map(async (entry) => {
        try {
          await publishCollabPresenceLeave(deps, entry)
        } catch {
          // Ephemeral by design: peers wait out the expiry instead.
        }
      }))
    },
  }
}
