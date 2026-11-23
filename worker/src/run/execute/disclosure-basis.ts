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
export type AdmittedSourceVersion = {
  /** Exact reviewed document-body grant; current publication/authority must still hold at external send. */
  disclosureGrantId?: string
  sharedIntoChannelId?: string
  sharedByUserId?: string
  kind: 'knowledge_version' | 'message' | 'platform_skill_version' | 'platform_skill_release' | 'email_message'
    | 'thought' | 'remember_revision'
  id: string
  version: string
  hash: string
}

export type ConsumedSourceSink = {
  recordAdmittedVersion?: (source: AdmittedSourceVersion) => void
  admittedVersions?: () => AdmittedSourceVersion[]
  add: (scope: BasisScope) => void
  addAll: (scopes: readonly BasisScope[]) => void
  /** Every source consumed so far, de-duplicated. Order is insertion order. */
  list: () => BasisScope[]
  size: () => number
  /** Personal material assembled into the run keeps its user basis even in the owner's own agent DM. */
  retainsOwnerScope: (userId: string) => boolean
  /** Human authors whose private conversation material entered this run. */
  privateConversationSources: () => PrivateConversationSource[]
  /** Records one human turn from a non-public conversation. */
  addPrivateConversationSource: (source: PrivateConversationSource) => void
  /** A chosen read of the asker's own orphan memory; retained lineage never becomes room access. */
  addOwnedOrphanMemorySource: (source: PrivateConversationSource, userId: string) => void
  /** Channel scopes attributable solely to a trusted owned-orphan memory chosen in this live turn. */
  ownedRequestedMemoryScopes: () => BasisScope[]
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
  /**
   * Records a transcript turn shared into this run's own room
   * (`resolveRoomSharedMessages`), and who shared it. Its lineage enters the
   * sink like any other read — so a hand-off, a message to another room or a
   * document written from it carries all of it — and is also kept apart,
   * because in the room it was shared into it is the room's to read
   * (`roomShareOf`, `agent-message.ts`). Admitted with the window, before
   * anything streams.
   */
  addRoomSharedTurn: (
    lineage: { basisScopes: readonly BasisScope[]; disclosureSources: readonly PrivateConversationSource[] },
    sharedByUserId: string,
  ) => void
  /**
   * The scopes that entered only through turns shared into the run's room,
   * each with who shared it. A scope any other read also brought in is not
   * listed: reading the source again is not reading what was shared.
   */
  roomSharedScopes: () => Array<{ scope: BasisScope; sharedBy: readonly string[] }>
  /**
   * Opens the asking person's own turn, once, when run setup has assembled
   * everything the platform puts in a run. From then on what enters the sink
   * was fetched by a read the run chose while that person, live, was asking —
   * so a reply built only on it is that person sharing it with the room
   * (docs/standards/disclosure-boundaries.md, rule 4; `roomShareOf`). Never
   * opened for a run with nobody behind it.
   */
  openRequestedReads: (asker: RequestedReadAsker) => void
  /** The person whose own turn is open, or null. */
  requester: () => RequestedReadAsker | null
  /**
   * The scopes that entered only after the asker's turn opened. A scope the
   * platform had already assembled — the window, a checkpoint, recall — is not
   * listed, however often a read brings it in again.
   */
  requestedScopes: () => BasisScope[]
  /**
   * This same sink, for context the platform assembles after the asker's turn
   * opened: a message that arrives in the run's conversation while it works
   * (`conversation-arrivals.ts`). The run did not choose to read it, so it is
   * recorded as the window is — never as a read the asker asked for, which
   * would let a reply built on it pass as that person sharing it with the room.
   */
  assembled: () => ConsumedSourceSink
}

/** The live person a turn is open for, what they may open and what they asked in. */
export type RequestedReadAsker = {
  /** The message the person asked in. */
  messageId: string
  /** `scopeType:scopeId` for every scope the person may open (their disclosure viewer). */
  scopeKeys: ReadonlySet<string>
  userId: string
}

const scopeKey = (scope: BasisScope): string => `${scope.scopeType}:${scope.scopeId}`

export const createConsumedSourceSink = (): ConsumedSourceSink => {
  const versions = new Map<string, AdmittedSourceVersion>()
  const seen = new Map<string, BasisScope>()
  const privateConversationSources = new Map<string, PrivateConversationSource>()
  const hostOutput = new Map<string, BasisScope>()
  const organizationWide = new Set<string>()
  // Scopes some read other than a room-shared turn brought in, and who shared
  // each scope a room-shared turn brought in.
  const direct = new Set<string>()
  const ordinaryReads = new Set<string>()
  const ownedMemoryReads = new Map<string, string>()
  const roomShared = new Map<string, Set<string>>()
  // Everything recorded before the asker's turn opened, and what came after.
  let asker: RequestedReadAsker | null = null
  const assembled = new Set<string>()
  const ownerScopes = new Set<string>()
  const requested = new Set<string>()

  // `chosen`: a read the run made itself, which counts as the asker's request
  // once their turn is open; assembled context never does.
  const record = (scope: BasisScope, sharedBy: string | null, chosen: boolean, ownedMemoryUserId?: string): void => {
    if (!scope.scopeType || !scope.scopeId) {
      return
    }
    const key = scopeKey(scope)
    if (!chosen && sharedBy === null && scope.scopeType === 'user') ownerScopes.add(scope.scopeId)
    if (ownedMemoryUserId) ownedMemoryReads.set(key, ownedMemoryUserId)
    else ordinaryReads.add(key)
    if (!seen.has(key)) {
      seen.set(key, { scopeId: scope.scopeId, scopeType: scope.scopeType })
    }
    if (asker && sharedBy === null && chosen) requested.add(key)
    else assembled.add(key)
    if (sharedBy === null) {
      direct.add(key)
      return
    }
    const sharers = roomShared.get(key) ?? new Set<string>()
    sharers.add(sharedBy)
    roomShared.set(key, sharers)
  }
  const recordPrivateSource = (
    source: PrivateConversationSource, sharedBy: string | null, chosen: boolean, ownedMemoryUserId?: string,
  ): void => {
    if (!source.sourceChannelId) return
    record({ scopeId: source.sourceChannelId, scopeType: 'channel' }, sharedBy, chosen, ownedMemoryUserId)
    const key = `${source.sourceChannelId}:${source.sourceAuthorUserId ?? 'unknown'}`
    if (!privateConversationSources.has(key)) {
      privateConversationSources.set(key, {
        sourceAuthorUserId: source.sourceAuthorUserId, sourceChannelId: source.sourceChannelId,
      })
    }
  }

  const view = (chosen: boolean): ConsumedSourceSink => {
    const add = (scope: BasisScope): void => record(scope, null, chosen)
    return {
      recordAdmittedVersion: source => versions.set(`${source.kind}:${source.id}:${source.version}`, { ...source }),
      admittedVersions: () => [...versions.values()],
      add,
      addAll: (scopes) => {
        for (const scope of scopes) {
          add(scope)
        }
      },
      list: () => [...seen.values()],
      size: () => seen.size,
      retainsOwnerScope: userId => ownerScopes.has(userId),
      privateConversationSources: () => [...privateConversationSources.values()],
      addPrivateConversationSource: (source) => recordPrivateSource(source, null, chosen),
      addOwnedOrphanMemorySource: (source, userId) => {
        const own = chosen && asker?.userId === userId && source.sourceAuthorUserId === userId
          && asker.scopeKeys.has(`user:${userId}`)
        recordPrivateSource(source, null, chosen, own ? userId : undefined)
      },
      ownedRequestedMemoryScopes: () => [...ownedMemoryReads.entries()]
        .filter(([key, userId]) => !ordinaryReads.has(key) && asker?.userId === userId)
        .flatMap(([key]) => { const scope = seen.get(key); return scope ? [scope] : [] }),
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
      addRoomSharedTurn: (lineage, sharedByUserId) => {
        for (const scope of lineage.basisScopes) record(scope, sharedByUserId, chosen)
        for (const source of lineage.disclosureSources) recordPrivateSource(source, sharedByUserId, chosen)
      },
      roomSharedScopes: () => [...roomShared.entries()]
        .filter(([key]) => !direct.has(key))
        .flatMap(([key, sharers]) => {
          const scope = seen.get(key)
          return scope ? [{ scope, sharedBy: [...sharers] }] : []
        }),
      openRequestedReads: (next) => {
        if (!asker) asker = next
      },
      requester: () => asker,
      requestedScopes: () => [...requested]
        .filter((key) => !assembled.has(key))
        .flatMap((key) => {
          const scope = seen.get(key)
          return scope ? [scope] : []
        }),
      assembled: () => view(false),
    }
  }
  return view(true)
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
  emailConversationScope,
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
 * send would stop. `correspondence` is null when the send answers none — a new
 * hosted-mail conversation goes to people party to nothing the run read.
 *
 * It reads the sink itself, organisation-wide reads included: another public
 * room or an organisation connector restricts nothing in the room, so it is
 * kept out of the basis (`addOrganizationWideRead`), but the recipient is
 * outside the organisation too.
 */
export const sourcesBeyondOutsideRecipient = (
  sink: Pick<ConsumedSourceSink, 'list' | 'organizationWideReads'>,
  own: { agentId: string; channelId: string; correspondence: BasisScope | null },
): BasisScope[] =>
  subtractImpliedScopes([...sink.list(), ...sink.organizationWideReads()], [
    ...(own.correspondence ? [own.correspondence] : []),
    { scopeId: own.channelId, scopeType: 'channel' },
    { scopeId: own.agentId, scopeType: 'agent' },
  ])
