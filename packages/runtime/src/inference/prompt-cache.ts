import { promptCacheKey } from '@deep/agent'
import type { ProviderMessage, ToolSchemaDescriptor } from './types.js'

// Stable cache key from the request's cacheable prefix: model + tool set + the
// leading system anchor. Only the anchor is hashed — it is the byte-stable
// block callers put first (persona, instructions, structural facts), while
// every volatile per-run line (clock, memory context, checkpoint notes) rides
// in later messages — so the key is identical across runs of the same agent
// and the provider routes them to the same prompt cache. Derived from content,
// so it needs no agent/run id threaded in.
//
// The hash itself is deep.agent's `promptCacheKey`, the one a laid-out prompt
// (`layoutPrompt`) hands back, so a run's main calls and its utility calls key
// the same bytes the same way. Without an anchor there is no key: a prompt
// that puts nothing stable first has nothing a provider could read back.
export const buildPromptCacheKey = (
  model: string,
  baseMessages: ProviderMessage[],
  tools: ToolSchemaDescriptor[] | undefined,
): string | undefined => {
  const anchor = baseMessages[0]
  if (!anchor) return undefined
  return promptCacheKey(model, (tools ?? []).map((tool) => tool.toolName), anchor)
}
