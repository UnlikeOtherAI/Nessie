import { subtractImpliedScopes } from '@nessie/runtime'
import { z } from 'zod'

/**
 * A scoped source a run consumed. Most scope types are `ThoughtAudienceType`
 * literals; `agent` names the people who can see that agent. Memories,
 * knowledge-base spaces, and transcript turns therefore still express their
 * provenance in one set-containment vocabulary.
 */
export type BasisScope = {
  scopeType: string
  scopeId: string
}

/** The durable representation used by message, run, and peer-mailbox basis rows. */
export const BasisScopeSchema = z.object({
  scopeId: z.string().min(1),
  scopeType: z.string().min(1),
})

/** A private conversation's channel scope and the human whose words were read. */
export type PrivateConversationSource = {
  /** Absent means a legacy or otherwise untraceable private source: deny export. */
  sourceAuthorUserId: string | null
  sourceChannelId: string
}

/** Durable private-conversation lineage for a delegated trigger or mailbox. */
export const PrivateConversationSourceSchema = z.object({
  sourceAuthorUserId: z.string().min(1).nullable(),
  sourceChannelId: z.string().min(1),
})
/**
 * Per-run accumulator of scoped sources the run actually consumed.
 *
 * A sink rather than a return value because sources arrive at different moments:
 * memories at setup, knowledge-base pages mid-loop from tool handlers, and
 * transcript turns as the conversation window is admitted. It lives on the run
 * context, so it is naturally serialised with the run — the tool dispatcher is
 * shared across runs and cannot hold this.
 *
 * Additive only. Nothing removes a source once consumed, which is what makes a
 * checkpoint's basis (and a compaction note's, since compaction only folds turns
 * the sink has already seen) correct without per-turn provenance.
 */
export type ConsumedSourceSink = {
  add: (scope: BasisScope) => void
  addAll: (scopes: readonly BasisScope[]) => void
  /** Every source consumed so far, de-duplicated. Order is insertion order. */
  list: () => BasisScope[]
  size: () => number
  /** Human authors whose private conversation material entered this run. */
  privateConversationSources: () => PrivateConversationSource[]
  /** Records one human turn from a non-public conversation. */
  addPrivateConversationSource: (source: PrivateConversationSource) => void
  /**
   * Records a local program's output under the scope of the conversation
   * local apps were launched in (`executor-host-output.ts`). The scope enters
   * the sink like any other; it is also kept apart as host output, because a
   * project write treats a public channel of its project as implied for that
   * stamp alone — the same scope from a recalled memory is not.
   */
  addHostOutputScope: (scope: BasisScope) => void
  /** The launch-conversation scopes host program output stamped, de-duplicated. */
  hostOutputScopes: () => BasisScope[]
  /**
   * Records that organisation-wide material entered the run — another public
   * room, a connector the whole organisation reaches. Kept out of `list()`,
   * so it is never persisted and never restricts anything: every reader and
   * destination inside the organisation already holds `organization:{id}`,
   * and as a stored basis row it would only make the readers that treat any
   * row as a restriction — message and ticket search, person-less ticket
   * readers — fail closed, and a dashboard that accepts any one organisation
   * row fail open. It is read by the one gate whose audience is outside the
   * organisation, `sourcesBeyondOutsideRecipient`.
   * Record through `recordOrganizationWideRead`, which exempts the run's room.
   */
  addOrganizationWideRead: (organizationId: string) => void
  /** `organization:{id}` for each organisation-wide read, de-duplicated. */
  organizationWideReads: () => BasisScope[]
}

const scopeKey = (scope: BasisScope): string => `${scope.scopeType}:${scope.scopeId}`

export const createConsumedSourceSink = (): ConsumedSourceSink => {
  const seen = new Map<string, BasisScope>()
  const privateConversationSources = new Map<string, PrivateConversationSource>()
  const hostOutput = new Map<string, BasisScope>()
  const organizationWide = new Set<string>()

  const add = (scope: BasisScope): void => {
    if (!scope.scopeType || !scope.scopeId) {
      return
    }
    const key = scopeKey(scope)
    if (!seen.has(key)) {
      seen.set(key, { scopeId: scope.scopeId, scopeType: scope.scopeType })
    }
  }

  return {
    add,
    addAll: (scopes) => {
      for (const scope of scopes) {
        add(scope)
      }
    },
    list: () => [...seen.values()],
    size: () => seen.size,
    privateConversationSources: () => [...privateConversationSources.values()],
    addPrivateConversationSource: (source) => {
      if (!source.sourceChannelId) return
      add({ scopeId: source.sourceChannelId, scopeType: 'channel' })
      const key = `${source.sourceChannelId}:${source.sourceAuthorUserId ?? 'unknown'}`
      if (!privateConversationSources.has(key)) {
        privateConversationSources.set(key, source)
      }
    },
    addHostOutputScope: (scope) => {
      if (!scope.scopeType || !scope.scopeId) return
      add(scope)
      const key = scopeKey(scope)
      if (!hostOutput.has(key)) hostOutput.set(key, { scopeId: scope.scopeId, scopeType: scope.scopeType })
    },
    hostOutputScopes: () => [...hostOutput.values()],
    addOrganizationWideRead: (organizationId) => {
      if (organizationId) organizationWide.add(organizationId)
    },
    organizationWideReads: () =>
      [...organizationWide].map((scopeId) => ({ scopeId, scopeType: 'organization' })),
  }
}

/**
 * Record organisation-wide material a run read: a public room's messages,
 * names or files, a recalled passage from one, or a connector installed for
 * the whole organisation or on one of its public rooms.
 *
 * It used to record nothing, because nothing inside the organisation is
 * restricted by it — which left the external send gates blind, and an
 * `auto_reply` mailbox could mail a public room's history out unasked. It is
 * not a channel scope: viewer channel scopes come from `ChannelMember` rows
 * alone, so that would withhold replies from everyone who reads the room
 * without having joined it. Nor is it in `list()` (`addOrganizationWideRead`).
 *
 * The room the run answers in is exempt. Its transcript is every run's own
 * context, its replies and the external send gates both imply it, and a hosted
 * mailbox answers in its own public room — recording it would park every reply.
 */
export const recordOrganizationWideRead = (
  sink: ConsumedSourceSink | undefined,
  room: { id: string; organizationId: string },
  sourceChannelId: string | null = null,
): void => {
  if (sink && sourceChannelId !== room.id) sink.addOrganizationWideRead(room.organizationId)
}

/**
 * The pure reply-basis computation lives in `@nessie/runtime` so the API (the
 * DeepWater research-run viewer predicate) and the worker derive "what this
 * destination already implies" from one implementation.
 */
export {
  computeReplyBasis,
  emailMailboxScope,
  subtractImpliedScopes,
} from '@nessie/runtime'

/**
 * What a run consumed that a recipient outside Nessie has no claim to: the
 * sources an outgoing email names on its approval, and the ones that stop a
 * hosted mailbox from sending on its own.
 *
 * Deliberately not `computeReplyBasis`. A room's organisation, project and
 * team imply the room's readers, but an email recipient is in none of them, so
 * team or organisation material that is unrestricted in the room is wholly
 * unauthorised for them. Three things are implied and nothing else: the
 * correspondence being answered, the room the run answers in (its memories of
 * earlier conversations carry that room's scope) and the agent itself, whose
 * own documents enter every run it makes. Without any one of the three every
 * send would stop.
 *
 * It reads the sink itself, organisation-wide reads included: another public
 * room or an organisation connector restricts nothing in the room, so it is
 * kept out of the basis (`addOrganizationWideRead`), but the recipient is
 * outside the organisation too.
 */
export const sourcesBeyondOutsideRecipient = (
  sink: Pick<ConsumedSourceSink, 'list' | 'organizationWideReads'>,
  own: { agentId: string; channelId: string; correspondence: BasisScope },
): BasisScope[] =>
  subtractImpliedScopes([...sink.list(), ...sink.organizationWideReads()], [
    own.correspondence,
    { scopeId: own.channelId, scopeType: 'channel' },
    { scopeId: own.agentId, scopeType: 'agent' },
  ])
