import type { Readable } from 'node:stream'

import type {
  NormalisedComment,
  NormalisedItem,
  NormalisedItemLabel,
  OutboundChange,
  SyncCheckpoint,
  SyncPage,
} from './items.js'
import type {
  WebhookDelivery,
  WebhookRegistration,
  WebhookRequest,
  WebhookSecrets,
} from './webhook.js'

/** The providers this codebase can speak to. Matches `BoardSourceProvider`. */
export type BoardSourceProvider = 'jira' | 'linear' | 'trello' | 'github'

export type CredentialBundle = {
  accessToken: string
  refreshToken?: string
  expiresAt?: string
  scopes: string[]
}

/**
 * What an adapter needs to make one call: the decrypted credential and the
 * identity it belongs to. Adapters never touch Prisma or the secret store.
 */
export type ConnectionContext = {
  authorityEpochId?: string
  teamId?: string
  /** Original grant, same absolute admission deadline; never refreshes authority at each hop. */
  assertCurrent?: () => Promise<void>
  connectionId: string
  organizationId: string
  ownerUserId: string
  provider: BoardSourceProvider
  externalAccountId: string
  externalTenantId: string
  credential: CredentialBundle
  /** A caller's bounded effect window; adapters still use the shared egress envelope. */
  signal?: AbortSignal
}

/** Already reviewed screenshot bytes; publication authority stays with the caller. */
export type UploadAssetInput = {
  filename: string
  mime: string
  bytes: Uint8Array
  /** Revalidate publication authority before each external effect. */
  beforeEffect?: () => Promise<void>
}

/** What `searchItems` is asked. Text is the provider's own relevance, not ours. */
export type RemoteItemQuery = {
  /** Free text, passed to whatever the provider calls a search. */
  text: string
  /** Hard ceiling on items returned; adapters clamp their own page size to it. */
  limit: number
}

/** One external container a person can attach: a Jira project, Linear team, … */
export type ContainerDescriptor = {
  /** The adapter's canonical string form, unique within the provider. */
  key: string
  /** The provider-specific object persisted as `BoardSource.container`. */
  container: Record<string, unknown>
  label: string
  /** A second line for the picker — the site, the org, the repo owner. */
  hint?: string
}

export type ContainerState = {
  id: string
  name: string
  /** The adapter's own reading of what this state means, used to seed mappings. */
  suggestedCategory: 'todo' | 'in_progress' | 'review' | 'done' | 'archived' | null
}

export type ContainerField = {
  key: string
  label: string
  /** Which of the seven custom-field types this external field lands in. */
  type: 'text' | 'number' | 'date' | 'url' | 'select' | 'multi_select' | 'user'
  options?: { id: string; label: string }[]
}

export type ContainerMember = {
  externalUserId: string
  displayName: string
  /** Only where the provider exposes it; used for exact-equality auto-matching. */
  email?: string
}

export type ContainerDescription = {
  states: ContainerState[]
  /** Provider projects inside this container; identifiers, never another ingest source. */
  projects?: { id: string; name: string; archived: boolean; state?: string }[]
  fields: ContainerField[]
  members: ContainerMember[]
  /**
   * The container's labels, first-class. An adapter that lists labels here
   * stops declaring a `labels` field.
   */
  labels?: NormalisedItemLabel[]
}

/** A provider file's bytes, as `fetchAsset` streams them. */
export type AssetStream = {
  stream: Readable
  contentType: string | null
  sizeBytes: number | null
}

export type OAuthExchangeInput = {
  code: string
  redirectUri: string
  codeVerifier?: string
}

export type ConnectResult = {
  externalAccountId: string
  externalTenantId: string
  credential: CredentialBundle
  grantedScopes: string[]
}

/** How a credential was obtained. Persisted, because the remedies differ. */
export type BoardSourceAuthMethodKind = 'oauth' | 'api_key'

/**
 * One field of a pasted credential. `secret` is write-only and never returned
 * by any route; the rest are stored in the clear because they are addresses
 * and identifiers, not secrets.
 */
export type CredentialField = {
  key: string
  label: string
  kind: 'secret' | 'text' | 'email' | 'url'
  /** Rendered under the field. Says where the value comes from, in words. */
  help?: string
  placeholder?: string
}

/**
 * What the admin renders. Declared by the adapter rather than hand-written per
 * provider, because the providers genuinely differ — one field for Linear, two
 * for Trello, four for Jira Cloud — and a form per vendor is four ways to drift.
 */
export type CredentialForm = {
  /** Where the person creates the credential. Linked from the form. */
  createUrl: string
  /** What that page is called, so the link can be a sentence rather than a URL. */
  createLabel: string
  fields: CredentialField[]
}

export type ApiKeyMethod = {
  readonly form: CredentialForm
  /**
   * Prove the pasted values work and say whose account they are. The adapter
   * composes the stored credential from the fields — Jira's is `email:token`,
   * Linear's is the key itself — so no route ever learns a provider's shape.
   *
   * Throws `SourceCredentialRejectedError` when the provider refuses them.
   */
  verify(values: Record<string, string>): Promise<ConnectResult>
}

export type OAuthMethod = {
  buildAuthorizeUrl(input: {
    state: string
    redirectUri: string
    codeChallenge?: string
  }): string
  exchange(input: OAuthExchangeInput): Promise<ConnectResult>
  refresh(credential: CredentialBundle): Promise<CredentialBundle>
}

/**
 * At least one method, enforced by `registerBoardSourceAdapter`. Both optional
 * rather than a discriminating flag: a route asks "is there an `apiKey`?" and
 * branches on the answer, instead of every consumer switching on a kind.
 */
export type BoardSourceAuthMethods = {
  oauth?: OAuthMethod
  apiKey?: ApiKeyMethod
}

/**
 * The contract every provider adapter implements — strictly the connector
 * layer: authentication, retrieval, normalisation, webhooks and one write. No
 * mapping decisions, no Nessie identity, no Prisma. Those live in
 * `@nessie/team-admin` `board-source-apply.ts`, which is the same boundary the
 * communications connector draws.
 */
export interface BoardSourceAdapter {
  readonly provider: BoardSourceProvider

  /**
   * Opt into the periodic incremental sweep. A provider with reliable webhooks
   * still declares one as the fallback, so a missed delivery costs freshness
   * rather than correctness.
   */
  readonly incrementalPollingIntervalMs?: number

  /** Hosts this adapter may reach. Enforced by `sourceFetch`. */
  readonly allowedHosts: readonly string[]

  /**
   * How a person may connect this provider. At least one method is present;
   * which ones depends on the vendor and on what the deployment configured.
   * Nothing outside this object ever asks how a credential was born.
   */
  readonly auth: BoardSourceAuthMethods

  listContainers(ctx: ConnectionContext): Promise<ContainerDescriptor[]>

  describeContainer(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
  ): Promise<ContainerDescription>

  /** One page, from `checkpoint`. Drives both the initial and incremental sync. */
  fetchPage(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    checkpoint: SyncCheckpoint,
    options: { syncWindowDays: number },
  ): Promise<SyncPage>

  /** Re-read specific items, after a webhook that carried ids only. */
  fetchItems(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    externalIds: string[],
  ): Promise<NormalisedItem[]>

  /**
   * Ask the provider its own question, live, and normalise the answer.
   *
   * This is deliberately *not* a second way to fill a board. §5's sync model
   * rejected live query-through for that job and still does: a board that
   * queried the vendor on every render would die with the provider and be
   * unreachable to an agent. What this serves is the opposite case — finding an
   * item that was never mirrored, because it is outside the sync window, in a
   * state the mapping drops, or simply newer than the last sweep. Nothing it
   * returns is written to a `Task`; the caller reads it and stops.
   *
   * Bounded to `container` on purpose. A source is one person's delegated
   * authority pointed at one Jira project, Linear team, Trello board or GitHub
   * repository, and a search that ranged wider would read containers the
   * project never attached under a credential lent for the one it did.
   *
   * Required rather than optional: every provider here has a first-class
   * search, and an adapter that quietly lacked one would answer "nothing
   * found" — indistinguishable from a real empty result.
   */
  searchItems(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    query: RemoteItemQuery,
  ): Promise<NormalisedItem[]>

  /**
   * Register the vendor webhook that pushes changes at this deployment.
   *
   * `null` means "this provider will not register one here" — no app-level
   * webhook, or a credential without the authority to create one — and is a
   * legitimate answer rather than a failure: every adapter declares
   * `incrementalPollingIntervalMs`, so the board stays correct and only loses
   * freshness. Throwing is reserved for a registration that *should* have
   * worked, which the sync turns into `WEBHOOK_REGISTRATION_FAILED`.
   *
   * `callback.secret` is offered for providers that let the caller choose the
   * signing secret (GitHub, Trello); one that mints its own (Linear) ignores it
   * and returns the minted one as `signingSecret`.
   */
  ensureWebhook(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    callback: { url: string; token: string; secret: string },
  ): Promise<WebhookRegistration | null>

  /**
   * Un-register a webhook this adapter created, so removing a source does not
   * leave the person's Linear or GitHub holding a callback at a URL that will
   * never answer again. Best-effort by contract: the caller ignores a refusal,
   * because a source must still be removable when the upstream is unreachable.
   * Absent on providers that never register one.
   */
  removeWebhook?(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    externalId: string,
  ): Promise<void>

  verifyWebhook(request: WebhookRequest, secrets: WebhookSecrets): boolean

  parseWebhook(request: WebhookRequest): WebhookDelivery

  /**
   * Apply one change upstream and return the vendor's echo. The mirror is
   * always written from the echo, never from the request, so what the board
   * shows is what the provider actually stored.
   */
  applyChange(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    item: { externalId: string; externalKey: string },
    change: OutboundChange,
    options?: { beforeEffect?: () => Promise<void> },
  ): Promise<NormalisedItem>

  // ─── Optional capabilities ────────────────────────────────────────────────
  // An adapter that lacks one is honest by omission rather than by a stub.

  /** Hosts `fetchAsset` may dial; the streaming envelope refuses everything else. */
  readonly assetHosts?: readonly string[]

  /**
   * Whether a URL found in comment text is one of this provider's files. Set
   * when the upload host also serves ordinary pages, so a host list would turn
   * every linked PR or card into a download; wins over `assetHosts` for the
   * inline scan.
   */
  isAssetUrl?(url: string): boolean

  /** Stream one provider file. `null` means it is gone upstream (404). */
  fetchAsset?(ctx: ConnectionContext, asset: { url: string }): Promise<AssetStream | null>

  /** Upload screenshot bytes to the provider's private storage, never a Nessie URL. */
  uploadAsset?(ctx: ConnectionContext, asset: UploadAssetInput): Promise<{ assetUrl: string }>

  /** Post a comment upstream and return the provider's echo. */
  createComment?(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    item: { externalId: string; externalKey: string },
    body: string,
    options?: { beforeEffect?: () => Promise<void> },
  ): Promise<NormalisedComment>

  /** Edit a comment upstream and return the provider's echo. */
  updateComment?(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    comment: { externalId: string },
    body: string,
  ): Promise<NormalisedComment>

  deleteComment?(
    ctx: ConnectionContext,
    container: Record<string, unknown>,
    comment: { externalId: string },
  ): Promise<void>
}
