// The targets a call touched, as typed keys for the run's work log
// (docs/standards/working-context.md#work-log-and-plan).
//
// A read's key comes from its own arguments; a write's from the structured
// result its tool returned. Nothing here reads a result's text. A key only
// canonicalises what was asked for (spacing, case, a fragment) and never
// judges what a call meant.

import { stableJsonStringify } from '@nessie/runtime'
import type { WorkReceiptDraft } from './execute/run-work-state.js'

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null
const query = (value: string): string => value.replace(/\s+/gu, ' ').toLowerCase()
const rest = (args: Record<string, unknown>, ...named: string[]): string => {
  const others = Object.fromEntries(Object.entries(args)
    .filter(([key, value]) => !named.includes(key) && key !== 'fresh' && value !== undefined))
  return Object.keys(others).length ? ` ${stableJsonStringify(others)}` : ''
}

/**
 * Reads whose repeat in the same run answers from the saved copy. A search
 * shown to the person as a card is an effect and is never answered so; a
 * knowledge page only at an exact version, because its draft can change.
 */
const REPEATABLE_READS: Record<string, (args: Record<string, unknown>) => string | null> = {
  web_fetch: args => {
    const url = text(args.url)
    return url ? `url:${url.split('#')[0]}${rest(args, 'url')}` : null
  },
  web_search: args => {
    const asked = text(args.query)
    return asked && args.present !== true ? `search:"${query(asked)}"${rest(args, 'query', 'present')}` : null
  },
  kb_page_read: args => {
    const page = text(args.pageId)
    const version = text(args.versionId)
    return page && version ? `kb:${page}@${version}${rest(args, 'pageId', 'versionId')}` : null
  },
  skill_read: args => {
    const skill = text(args.skillId)
    return skill ? `skill:${skill}/${text(args.path) ?? 'SKILL.md'}${rest(args, 'skillId', 'path')}` : null
  },
}

/** The read tools that take `fresh: true`. */
export const REPEATABLE_READ_TOOLS: ReadonlySet<string> = new Set(Object.keys(REPEATABLE_READS))

export const readTargetKey = (toolName: string, args: Record<string, unknown>): string | null =>
  REPEATABLE_READS[toolName]?.(args) ?? null

/** A repeatable read's `fresh` belongs to the saved-copy layer; the tool itself never sees it. */
export const withoutFresh = (toolName: string, args: Record<string, unknown>): Record<string, unknown> => {
  if (!REPEATABLE_READ_TOOLS.has(toolName) || !('fresh' in args)) return args
  return Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'fresh'))
}

/** A catalog search that found no granted operation: the negative the log keeps. */
export const catalogMissReceipt = (asked: unknown): WorkReceiptDraft | null => {
  const searched = text(asked)
  return searched ? { kind: 'not_found', targetKey: `catalog:"${query(searched)}"` } : null
}

/** The Outbox items a prepare or revise call created or changed, from its structured result. */
export const outboxReceipts = (created: ReadonlyArray<{ id: string; address: string }>,
  changed: readonly string[]): WorkReceiptDraft[] => [
  ...created.map(item => ({ kind: 'created' as const, targetKey: `outbox:${item.id}`, label: item.address })),
  ...changed.map(id => ({ kind: 'changed' as const, targetKey: `outbox:${id}` })),
]
