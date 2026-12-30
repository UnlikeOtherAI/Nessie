// The part of T3's module that `src/` calls. T3's own types need its schema packages, which stay behind.
export type Message = { readonly source: unknown; readonly values: Record<string, unknown> }
export type Resolve = (message: unknown) => string
export type Item = Record<string, unknown> & { readonly type: string; readonly status: string; readonly id: string }
export type ItemRow = {
  readonly id?: string
  readonly sourceThreadId: string
  readonly sourceItemId: string
  readonly visibility: string
  readonly position: number
  readonly item: Item
}
export type Entry = {
  readonly itemType?: string
  readonly structuredPayload?: Record<string, unknown>
  readonly questionAnswer?: unknown
}
export type Activity = {
  readonly id: string
  readonly createdAt: string
  readonly runId: string | null
  readonly summary: string
  readonly canExpand: boolean
  readonly icon: string
  readonly status: 'success' | 'failure' | 'neutral' | null
  readonly live?: boolean
  /** The row belongs to a group a person opened, which T3 lists in a box of its own. */
  readonly groupedToolDetail?: boolean
  readonly groupStandIn?: { readonly groupId: string; readonly label: string }
  readonly workEntry: Entry
  readonly projectedItem: ItemRow
  readonly getFullDetail: () => string | null
}
export type FeedMessage = {
  readonly id: string
  readonly role: 'user' | 'assistant'
  readonly text: string
  readonly attachments: ReadonlyArray<{ readonly id: string; readonly name: string }>
  readonly runId: string | null
  readonly streaming: boolean
  readonly inputIntent?: string
  readonly senderThreadId?: string
  readonly linkedSender?: { readonly title?: string; readonly threadId?: string; readonly environmentId?: string }
  readonly idleCompaction?: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly projectedItem?: ItemRow
}
type Base = {
  readonly id: string; readonly createdAt: string; readonly runId: string | null
  /** More work follows at once, so no gap is left under this row. */
  readonly continuesWorkLog?: boolean
}
export type FeedEntry =
  | Base & { readonly type: 'message'; readonly message: FeedMessage }
  | Base & {
    readonly type: 'activity-group'; readonly activities: readonly Activity[]
    readonly agentToggle?: { readonly groupId: string; readonly count: number; readonly expanded: boolean }
  }
  | Base & {
    readonly type: 'run-fold'; readonly label: string; readonly expanded: boolean; readonly workingSince?: string
    readonly agents?: { readonly active: number; readonly total: number }; readonly agentsOnly?: boolean
    readonly deferredWorkItemIds?: readonly string[]
  }
  | Base & {
    readonly type: 'work-toggle'; readonly groupId: string; readonly summary: string; readonly expanded: boolean
    readonly hasFailure?: boolean; readonly shimmer?: boolean; readonly summaryKind: string; readonly thought?: string
    readonly toolSurface?: string; readonly summaryToolIcon?: string
  }
  | Base & { readonly type: 'sent-message'; readonly text: string }
  | Base & { readonly type: 'viewed-images'; readonly images: ReadonlyArray<{ readonly path: string }> }
  | Base & { readonly type: 'thinking' | 'html-render' | 'home-widget' | 'mcp-app' }
export type LatestRun = {
  readonly runId: string; readonly status: string
  readonly startedAt: string | null; readonly completedAt: string | null
}
export type FeedCache = { readonly __feedCache: true }

export type Choice = {
  readonly id: string; readonly label: string; readonly description?: string; readonly isDefault?: boolean
}
export type Descriptor = {
  readonly id: string; readonly label: string; readonly type: 'select' | 'boolean'
  readonly options?: readonly Choice[]; readonly currentValue?: string | boolean
}
export type OptionValue = { readonly id: string; readonly value: string | boolean }
export type Selection = {
  readonly instanceId: string; readonly model: string; readonly options?: readonly OptionValue[]
}
export type SubProvider = { readonly name: string; readonly unavailableReason?: string }
export type ModelOption = {
  readonly key: string; readonly slug: string; readonly label: string; readonly shortName?: string
  readonly subtitle: string; readonly providerKey: string; readonly providerLabel: string
  readonly providerDriver: string
  readonly providerBadge?: { readonly showBadge: boolean; readonly initials: string; readonly accentColor?: string }
  readonly isDefault: boolean; readonly isLegacy: boolean; readonly isUnavailable?: boolean; readonly notice?: string
  readonly capabilities: unknown; readonly supportedRuntimeModes?: readonly string[]; readonly selection: Selection
}
export type ProviderGroup = {
  readonly providerKey: string; readonly providerLabel: string; readonly models: readonly ModelOption[]
  readonly updateRequired?: unknown; readonly subProviders?: readonly SubProvider[]
}
export type RuntimeChoice = { readonly mode: string; readonly label: unknown; readonly description: unknown }

export function fill(message: unknown, words?: unknown, locale?: string): string
export function buildThreadFeed(rows: readonly ItemRow[], options: {
  attempts?: readonly unknown[]; nodes?: readonly unknown[]; cache?: FeedCache; resolve?: Resolve; locale?: string
}): readonly FeedEntry[]
export function createThreadFeedCache(): FeedCache
export function deriveThreadFeedPresentation(
  feed: readonly FeedEntry[], latest: LatestRun | null, openRuns: ReadonlySet<string>, openGroups: ReadonlySet<string>,
  workingSince: string | null, runlessWork: boolean, cache: FeedCache, display: {
    toolCallVisibility: string; revealedMessageId: string | null; hasSubagents?: boolean; environmentId?: string
  }, resolve: Resolve, locale: string,
): FeedEntry[]
export function terminalAnswerIds(feed: readonly FeedEntry[]): ReadonlySet<string>
export function feedReplyIsInProgress(
  message: FeedMessage, state: { unsettledRunId: string | null; runlessWorkActive: boolean },
): boolean
export function isContextCompactionActivityGroup(entry: FeedEntry): boolean
export function isContextHandoffActivityGroup(entry: FeedEntry): boolean
export function threadFeedCompactionLabels(
  feed: readonly FeedEntry[], resolve: Resolve,
): ReadonlyMap<string, { readonly title: string; readonly compacting: string }>
export function workEntryRowLabel(entry: Entry, expanded: boolean, resolve: Resolve): string
export function contextCompactionTokenCounts(
  item: Item, locale: string,
): { readonly before: string; readonly after: string } | null
export function resolveWorkEntryToolPresentation(
  entry: Entry, status: undefined, resolve: Resolve,
): { readonly icon: string; readonly displayName: string } | null
export function toolCallLines(input: { command?: string; args?: unknown }): {
  readonly command: string | null; readonly argsText: string | null
  readonly args: ReadonlyArray<{ readonly key: string; readonly text: string }> | null
}
export function turnItemOutputText(item: Item): string | null
export function resolveHandoffEndpoints(item: Item, runs: readonly unknown[]): {
  readonly from: ReadonlyArray<{ readonly instanceId: string; readonly model?: string }>
  readonly to: { readonly instanceId: string; readonly model?: string }
}
export type ThreadRef = { readonly environmentId: string; readonly threadId: string }
export type ThreadLink = { readonly environmentId: string | null; readonly threadId: string; readonly hosted?: boolean }
export function bareThreadLinks(text: string): readonly string[]
export function hostedThreadLink(ref: ThreadRef): string
export function parseThreadLinkHref(href: string): ThreadLink | null
export function threadLinkCandidates(link: ThreadLink, environmentId: string): readonly ThreadRef[]
export function guessThreadLinkRef(link: ThreadLink, refs: readonly ThreadRef[]): ThreadRef | null
export function threadReadTarget(item: Item, environmentId: string): {
  readonly ref: ThreadRef; readonly title: string | null
} | null
export function threadActionReference(item: Item, environmentId: string): ThreadRef | null
export function notificationChildThreadId(source: object): string | undefined
export function resolveModelSwitchLabel(change: unknown, providers: readonly unknown[]): string | null
export function resolveUserMessagePresentation(message: FeedMessage): {
  readonly text: string; readonly attribution: 'automation' | 'agent' | 't3code' | 'guest' | null
  readonly guestName?: string
}
export function resolveUserMessageGrouping(
  message: FeedMessage | undefined, previous: FeedMessage | undefined, next: FeedMessage | undefined,
): { readonly groupedWithNext: boolean; readonly continuesSteer: boolean }
export function resolveUserMessageDelivery(input: {
  intent: string | undefined; status: string | undefined; continuesSteer: boolean
}): { readonly isSteer: boolean; readonly state: string } | null
export function resolveUserMessageIntentBadge(
  intent: string | undefined, delivery: ReturnType<typeof resolveUserMessageDelivery>, resolve: Resolve,
): { readonly label: string | null; readonly problemLabel?: string } | null
export function isCompactionCommandMessage(message: FeedMessage): boolean
export function isThreadMoveMessage(message: FeedMessage): boolean
export function resolveSubagentRowPresentation(agent: Item, child: boolean, resolve: Resolve): {
  readonly title: string; readonly statusLabel: string; readonly tone: string; readonly live: boolean
  readonly detail: string | null; readonly runsOn: string | null
}
export function subagentCardElapsed(
  agents: readonly Item[], now: number, resolve: Resolve, locale: string,
): string | null
export function formatWholeSecondsDuration(ms: number, resolve: Resolve): string

export function buildModelOptions(
  config: unknown, selection: Selection | null, locked: string | undefined, project: string | null, hidden?: boolean,
): readonly ModelOption[]
export function groupByProvider(options: readonly ModelOption[]): readonly ProviderGroup[]
export function withStoredThreadModelOptions(option: ModelOption, stored: Selection): Selection
export function resolveProviderOptionDescriptors(
  input: { capabilities: unknown; selections: readonly OptionValue[] | undefined },
): readonly Descriptor[]
export function applyProviderOptionSelection(
  descriptors: readonly Descriptor[], change: OptionValue,
): readonly OptionValue[] | null
export function favoriteCatalogModels(
  groups: readonly ProviderGroup[], favorites: ReadonlySet<string>,
): readonly ModelOption[]
export function searchCatalogModels(
  groups: readonly ProviderGroup[], query: string, favorites: ReadonlySet<string>,
): readonly ModelOption[]
export function isCatalogModelVisible(model: ModelOption): boolean
export function modelFavoriteKey(provider: string, model: string): string
export function groupModelsBySubProvider(
  models: readonly ModelOption[], subs: readonly SubProvider[], name: (model: ModelOption) => string,
): {
  readonly ungrouped: readonly ModelOption[]
  readonly groups: ReadonlyArray<{ readonly subProvider: SubProvider; readonly models: readonly ModelOption[] }>
}
export function formatProviderUpdateRequiredNotice(
  update: unknown, query: string, resolve: Resolve, locale: string,
): string | null
export function buildTraitsTriggerDisplay(input: {
  descriptors: readonly Descriptor[]; primarySelectDescriptorId: string | null; ultrathinkPromptControlled: boolean
  modelSelection?: Selection | null; reportedModelSelection?: Selection | null
}, resolve: Resolve): { readonly label: string }
export function getPromptControlledTraits(descriptors: readonly Descriptor[], prompt: string): {
  readonly primarySelectDescriptor: Descriptor | null; readonly ultrathinkPromptControlled: boolean
  readonly ultrathinkInBodyText: boolean
}
export function getProviderOptionCurrentLabel(descriptor: Descriptor, selection?: Selection | null): string | undefined
export function getProviderOptionCurrentValue(
  descriptor: Descriptor, selection?: Selection | null,
): string | boolean | undefined
export function selectableProviderOptionChoices(descriptor: Descriptor): readonly Choice[]
export function runtimeModeChoicesForSupportedModes(modes: readonly string[] | undefined): readonly RuntimeChoice[]
export function compatibleRuntimeModeForChoices(mode: string, choices: readonly RuntimeChoice[]): string

export function absoluteFilePathMatches(markdown: string): ReadonlyArray<{
  readonly path: string; readonly href: string
}>
export function extractInlineCodeSpans(markdown: string): string[]
export function extractMarkdownLinkHrefs(markdown: string): string[]
export function inlineCodeFileLinkRegexFor(windowsDrivePaths: boolean | undefined): RegExp
export function isInlineCodeFileLink(code: string, fileLink: RegExp): boolean
export function safeDecodeURIComponent(value: string): string
export function resolveMarkdownLinkPresentation(href: string):
  | { readonly kind: 'file'; readonly icon: string; readonly label: string; readonly path: string }
  | { readonly kind: 'external' | 'link' }

type Phrase = () => Message
export const phrases: {
  readonly activeAgents: (count: number) => Message
  readonly agents: (count: number) => Message
  readonly agentsDone: (count: number) => Message
  readonly showMore: (count: number) => Message
  readonly workingFor: (duration: string) => Message
  readonly addFavorite: (provider: string, model: string) => Message
  readonly removeFavorite: (provider: string, model: string) => Message
  readonly compacted: (title: string, before: string, after: string) => Message
} & Readonly<Record<
  'showLess' | 'handoff' | 'moved' | 'compaction' | 'compacting' | 'sentByT3' | 'scheduledTask' | 'agent' | 'usageLimit'
  | 'thinking' | 'noOutput' | 'options' | 'favorites' | 'runtime' | 'defaultModel' | 'legacyModel' | 'unavailableModel'
  | 'olderLess' | 'olderMore'
  | 'noMatches' | 'noFavorites' | 'noModels' | 'findModel' | 'chooseModel' | 'askAnything' | 'copied'
  | 'showFullMessage' | 'agentList' | 'copyMessage' | 'shareResponse' | 'openThread' | 'scrollToEnd'
  | 'stopAgent' | 'readAloud' | 'stopReading', Phrase>>
