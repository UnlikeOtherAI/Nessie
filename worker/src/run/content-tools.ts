import { readFile, readdir } from 'node:fs/promises'
import { dirname, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  HttpFetchError,
  runWebSearch,
  type WebSearchOptions,
  type WebSearchOutput,
} from './builtin-handlers/index.js'
import { postWebSearchCard } from './web-search-card.js'
import { readPublicWebPage, previewWebPage } from './web-page-reader.js'
import { MAX_TOOL_RESULT_CHARS, truncate } from './tool-util.js'
import type {
  BuiltinToolRuntimeContext,
  ToolExecutionResult,
} from './tool-types.js'

// Read-only "content" tools the agent uses to bring in outside information:
// Ledger-metered web search, web fetch (a single URL), and project document read.

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const docsRoot = resolve(repoRoot, 'docs')
const docsRootPrefix = `${docsRoot}${sep}`

const collectMarkdownFiles = async (directory: string): Promise<string[]> => {
  const entries = await readdir(directory, { withFileTypes: true })
  const files = await Promise.all(
    entries.map(async (entry) => {
      const fullPath = resolve(directory, entry.name)
      if (entry.isDirectory()) {
        return collectMarkdownFiles(fullPath)
      }

      return entry.name.endsWith('.md') ? [fullPath] : []
    }),
  )

  return files.flat()
}

const resolveDocsPath = (candidatePath: string): string | null => {
  const resolvedPath = resolve(repoRoot, candidatePath)
  return resolvedPath === docsRoot || resolvedPath.startsWith(docsRootPrefix)
    ? resolvedPath
    : null
}

/** A positive integer argument (page, count) or nothing — never a zero or a NaN. */
export const coercePositiveInteger = (value: unknown): number | undefined => {
  const parsed =
    typeof value === 'number'
      ? value
      : typeof value === 'string'
        ? Number.parseInt(value, 10)
        : NaN
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

/**
 * One entry point for every web search a run makes — the agent tool and the
 * workflow step both come through here, so provenance and paging are decided
 * in one place.
 *
 * The query is passed through verbatim. It used to have `search`, `latest`,
 * `web` and friends stripped out of it by a regex, which mangled honest
 * queries ("latest iPhone" → "iPhone", "web design" → "design"), only worked
 * in English, and was exactly the content keyword-matching `AGENTS.md`
 * forbids. Writing a good query is the model's job.
 */
export const collectWebSearchResults = async (
  query: string,
  page: number | undefined,
  context: Omit<WebSearchOptions, 'page'>,
): Promise<WebSearchOutput> =>
  runWebSearch(query, {
    ...context,
    page,
  })

/** Workflow compatibility fields accompany the shared full source result. */
export const collectWebFetchResult = async (rawUrl: string, signal?: AbortSignal) => {
  try {
    const page = await readPublicWebPage(rawUrl, signal)
    const truncated = page.responseTruncated || page.text.length > MAX_TOOL_RESULT_CHARS
    return { ...page, content: page.text.slice(0, MAX_TOOL_RESULT_CHARS), truncated }
  } catch (error) {
    if (error instanceof Error) throw new HttpFetchError(error.message)
    throw error
  }
}

const selectDocumentPath = async (prompt: string): Promise<string | null> => {
  const explicitPathMatch = prompt.match(/\bdocs\/[A-Za-z0-9._/-]+\.md\b/)
  if (explicitPathMatch) {
    return resolveDocsPath(explicitPathMatch[0])
  }

  const files = await collectMarkdownFiles(docsRoot)
  if (files.length === 0) {
    return null
  }

  const tokens = prompt
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3)

  const ranked = files
    .map((filePath) => {
      const haystack = filePath.toLowerCase()
      const score = tokens.reduce(
        (current, token) => current + (haystack.includes(token) ? 1 : 0),
        0,
      )

      return { filePath, score }
    })
    .sort((left, right) => right.score - left.score)

  return ranked.find((entry) => entry.score > 0)?.filePath ?? null
}

export const shouldUseDocumentRead = (prompt: string): boolean =>
  /\b(doc|docs|read|spec|phase|architecture|implementation)\b/i.test(prompt) ||
  /\bdocs\/[A-Za-z0-9._/-]+\.md\b/.test(prompt)

export const shouldUseWebSearch = (prompt: string): boolean =>
  /\b(search|latest|look up|lookup|find on the web|web)\b/i.test(prompt)

export const runDocumentReadTool = async (prompt: string): Promise<ToolExecutionResult> => {
  const filePath = await selectDocumentPath(prompt)
  if (!filePath) {
    return {
      inputSummary: 'document query',
      outputPreview: 'No matching project documentation file was found.',
      toolName: 'document_read',
    }
  }

  const content = await readFile(filePath, 'utf8')
  return {
    inputSummary: filePath.replace(`${repoRoot}/`, ''),
    outputPreview: truncate(content),
    toolName: 'document_read',
  }
}

export const runWebFetchTool = async (url: string, signal?: AbortSignal): Promise<ToolExecutionResult> => {
  const result = await collectWebFetchResult(url, signal)
  return {
    inputSummary: result.url,
    outputPreview: previewWebPage(result),
    toolName: 'web_fetch',
  }
}

export const runWebSearchTool = async (
  context: BuiltinToolRuntimeContext,
  prompt: string,
  options: { count?: number; page?: number; present?: boolean } = {},
): Promise<ToolExecutionResult> => {
  const result = await collectWebSearchResults(prompt, options.page, {
    attribution: attributionFromActorContext(context.actorContext, {
      agentId: context.agentId,
      agentKind: context.agentKind,
      runId: context.run.id,
    }),
    ...(options.count === undefined ? {} : { count: options.count }),
    ledgerIdentity: context.ledgerIdentity,
    toolCallId: context.toolCallId ?? '',
  })

  // Presenting is a second, visible act: the model gets the same grounded
  // results either way, and a card only appears because it asked for one.
  const presented = options.present ? await postWebSearchCard(context, result) : null

  return {
    inputSummary:
      [
        result.query,
        result.page > 1 ? `(page ${result.page})` : '',
        presented ? '(presented)' : '',
      ].filter(Boolean).join(' '),
    outputPreview: truncate(
      presented
        ? `${result.text}\n\nPosted these results to the conversation as a search card `
          + 'the person can page through. Do not repeat the list back to them; say what '
          + 'it means.'
        : result.text,
    ),
    toolName: 'web_search',
  }
}
