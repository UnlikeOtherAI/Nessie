// Agent cache keys. The rules every keys.ts answers to — a family root
// that prefixes its members, and no key spelled as a literal at a call site —
// are documented in src/lib/query-keys.ts and enforced by
// test/query-key-invariants.test.ts.

export const agentKeys = {
  all: ['agents'] as const,
  retiredIdentities: ['agents', 'retired-identities'] as const,
  retired: (generation: string | null) => ['agents', 'retired-identities', generation] as const,
  pausedPrivateCount: ['agents', 'paused-private-count'] as const,
  // The org-wide list is a different corpus from the caller's own agents, and
  // both live under the family root so one invalidation covers them.
  allScopes: ['agents', 'all'] as const,
  detail: (agentId?: string, contentScope: string | null = null) =>
    ['agents', agentId, 'detail', contentScope] as const,
  menu: (scope: 'visible' | 'all') => scope === 'all'
    ? ['agents', 'all', 'menu'] as const : ['agents', 'menu'] as const,
  activity: (agentId?: string) => ['agents', agentId, 'activity'] as const,
  availability: (agentId?: string, contentScope: string | null = null) =>
    ['agents', agentId, 'availability', contentScope] as const,
  children: (agentId?: string) => ['agents', agentId, 'children'] as const,
  // Every conversation with this agent the caller is privy to
  // (docs/plans/2026-09-08-agent-conversations.md). Keyed on the agent because
  // that is what the list is *of*: the rail beside a conversation and the
  // agent page's own tab read the same rows, so they share one cache entry.
  conversations: (agentId?: string) => ['agents', agentId, 'conversations'] as const,
  // One room's conversations, read a page of `pageSize` at a time and, in the
  // agent DM's own column, narrowed by what the reader searched for: the DM's
  // column and tab list them in full, its sidebar tree (Tree) opens with the
  // recent ones and pages fifteen at a time. Children of `conversations`, so
  // every invalidation of the agent's list reaches them. An unsearched room
  // list is what the read cache keeps on disk (`read-cache-policy.ts`); a
  // search never is.
  //
  // `bound` splits an agent DM's list in two: `only` is its Ongoing section
  // (conversations a source reports into), `exclude` the chats below it
  // (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors). Empty
  // is the whole list.
  roomConversations: (agentId: string, channelId: string, pageSize: number | null, search = '', bound = '') =>
    ['agents', agentId, 'conversations', 'room', channelId, pageSize, search, bound] as const,
  sidebarConversations: (agentId: string, channelId: string, pageSize: number, bound = '') =>
    ['agents', agentId, 'conversations', 'sidebar', channelId, pageSize, bound] as const,
  // The newest page of one room's conversations, read for the one that is
  // latest (`useLatestAgentConversation`): a key of its own, so that asking
  // never re-reads every page of a list somebody has scrolled.
  latestConversation: (agentId: string, channelId: string) =>
    ['agents', agentId, 'conversations', 'latest', channelId] as const,
  // `work` names the workspace threads the agent's Activity page folds
  // (ticket work, document reviews, event subjects); absent, the conversations
  // themselves. `projectId` narrows `work` to one project's, as a project
  // conversation's Tickets tab asks; `bound` is the room list's.
  browsedConversations: (
    agentId: string, pageSize: number | null, search = '', work = '', bound = '', projectId = '',
  ) => ['agents', agentId, 'conversations', 'browse', pageSize, search, work, bound, projectId] as const,
  communications: (agentId?: string, search = '') => ['agents', agentId, 'communications', search] as const,
  communication: (agentId?: string, communicationId?: string) =>
    ['agents', agentId, 'communication', communicationId] as const,
  suggestions: (agentId: string, channelId: string) =>
    ['agents', agentId, 'conversations', 'suggestions', channelId] as const,
  documents: (agentId?: string) => ['agents', agentId, 'documents'] as const,
  skills: (agentId: string) => ['agents', agentId, 'skills'] as const,
  skillCatalogue: (agentId: string) => ['agents', agentId, 'skills', 'catalogue'] as const,
  skillCategories: (agentId: string) => ['agents', agentId, 'skills', 'categories'] as const,
  skillDocument: (agentId: string, skillId: string | undefined, path: string) =>
    ['agents', agentId, 'skills', 'reader', skillId, path] as const,
  messages: (agentId: string) => ['agents', agentId, 'messages'] as const,
  funding: (agentId: string, teamId?: string, contentScope: string | null = null) =>
    ['agents', agentId, 'model-funding', teamId ?? null, contentScope] as const,
  models: ['agents', 'models'] as const,
  telephoneVoiceModels: (generation: string) => ['agents', 'telephone-voice', 'models', generation] as const,
  telephoneVoiceChoice: (agentId: string, generation: string) =>
    ['agents', 'telephone-voice', 'choice', agentId, generation] as const,
  // The catalogue marks the current binding. A new one needs a fresh read even during the cache lifetime.
  modelOptions: (agentId?: string, contentScope: string | null = null, privateCreate = false,
    bindingId?: string | null) => ['agents', 'models', agentId ?? (privateCreate ? 'private-create' : 'create'),
    ...(agentId && bindingId ? [bindingId] : []), contentScope] as const,
  runFailures: (agentId?: string) => ['agents', agentId, 'run-failures'] as const,
  runTools: (agentId?: string, runId?: string) =>
    ['agents', agentId, 'runs', runId, 'tools'] as const,
  status: (agentId?: string) => ['agents', agentId, 'status'] as const,
  // An absent id keeps its slot rather than collapsing to a placeholder, so a
  // disabled render and an enabled one agree on cache identity.
  triggers: (agentId?: string) => ['agents', agentId, 'triggers'] as const,
  // Live run state. Deliberately a child of the trigger-list key: it holds its
  // own fast refetch cadence while something is running, and every existing
  // invalidation of the list already reaches it, so firing or pausing a
  // trigger refreshes what the row says it is doing.
  emailTriggerOptions: (agentId?: string) => ['agents', agentId, 'email-trigger-options'] as const,
  managedRunSources: (generation: string, agentId: string) =>
    ['agents', 'managed-run-sources', generation, agentId] as const,
  triggerSources: (agentId?: string) => ['agents', agentId, 'trigger-sources'] as const,
  triggerActivity: (agentId?: string) => ['agents', agentId, 'triggers', 'activity'] as const,
}
