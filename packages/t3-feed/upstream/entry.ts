// The parts of T3 Code that Nessie draws sessions from. `scripts/extract.mjs` bundles this against a T3 checkout.
export { buildThreadFeed, createThreadFeedCache, deriveThreadFeedPresentation, feedReplyIsInProgress,
  isContextCompactionActivityGroup, isContextHandoffActivityGroup, terminalAnswerIds, threadFeedCompactionLabels,
  workEntryRowLabel,
} from '@t3tools/client-runtime/work-log/thread-feed'
export { buildTraitsTriggerDisplay, getPromptControlledTraits, getTraitSelectChange, selectableProviderOptionChoices,
} from '@t3tools/client-runtime/model-traits'
export { contextCompactionTokenCounts, resolveWorkEntryToolPresentation,
} from '@t3tools/client-runtime/work-log/presentation'
export { threadReadTarget, threadActionReference, toolCallLines, turnItemOutputText,
} from '@t3tools/client-runtime/work-log/item-detail'
export { notificationChildThreadId } from '@t3tools/client-runtime/state/thread-execution'
export {
  bareThreadLinks, guessThreadLinkRef, hostedThreadLink, parseThreadLinkHref, threadLinkCandidates,
} from '@t3tools/shared/threadLinks'
export { resolveHandoffEndpoints, resolveModelSwitchLabel } from '@t3tools/client-runtime/handoff'
export { resolveUserMessageDelivery, resolveUserMessageGrouping, resolveUserMessagePresentation,
} from '@t3tools/client-runtime/user-message'
export { formatWholeSecondsDuration } from '@t3tools/shared/orchestrationTimingCopy'
export { resolveUserMessageIntentBadge } from 'apps/mobile/src/features/threads/userMessageIntentBadge'
export { resolveSubagentRowPresentation } from 'apps/mobile/src/features/threads/threadAgentsPresentation'
export { subagentCardElapsed } from 'apps/mobile/src/features/threads/subagent-card-presentation'
export { phrases } from './phrases'
export { absoluteFilePathMatches, extractInlineCodeSpans, extractMarkdownLinkHrefs,
  inlineCodeFileLinkRegexFor, isInlineCodeFileLink, safeDecodeURIComponent,
} from '@t3tools/shared/markdownLinks'
export { resolveMarkdownLinkPresentation } from 'apps/mobile/src/lib/markdownLinks'
export { groupModelsBySubProvider } from '@t3tools/client-runtime/providerSubProviders'
export { formatProviderUpdateRequiredNotice } from '@t3tools/client-runtime/providerUpdateRequiredModels'
export { getProviderOptionCurrentLabel, getProviderOptionCurrentValue } from '@t3tools/shared/model'
export { buildModelOptions, groupByProvider, withStoredThreadModelOptions } from 'apps/mobile/src/lib/modelOptions'
export { applyProviderOptionSelection, resolveProviderOptionDescriptors } from 'apps/mobile/src/lib/providerOptions'
export { favoriteCatalogModels, isCatalogModelVisible, modelFavoriteKey, searchCatalogModels,
} from 'apps/mobile/src/features/threads/thread-settings-sheet-state'
export { compatibleRuntimeModeForChoices, runtimeModeChoicesForSupportedModes,
} from 'apps/mobile/src/features/threads/thread-settings-options'
export { fill, isCompactionCommandMessage, isThreadMoveMessage } from 'gt-i18n'
