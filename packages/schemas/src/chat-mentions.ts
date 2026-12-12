type MentionKind = 'user' | 'agent'
type MentionTarget = { name: string; id: string; kind: MentionKind }

const beforeName = /[\s([{“‘"']/u
const afterName = /^[\s.,!?;:()[\]{}“”‘’"']/u
const attachedPunctuation = /^[.:][\p{L}\p{M}\p{N}_]/u
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

function mentionIds(value: unknown): Set<string> {
  return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : [])
}

export function chatMentionIds(message?: { metadata?: unknown; editedAt?: unknown }) {
  // Edits replace the text but keep the delivery metadata of the original post.
  const mentions = message?.editedAt ? {} : record(record(message?.metadata).mentions)
  return { user: mentionIds(mentions.userIds), agent: mentionIds(mentions.agentIds) }
}

export function createChatMentionMatcher<T extends MentionTarget>(directory: readonly T[]) {
  const groups = new Map<string, { pattern: RegExp; targets: T[] }>()
  for (const target of directory) {
    const name = target.name.trim().normalize('NFC')
    if (!name || !target.id) continue
    const key = name.toLowerCase()
    const existing = groups.get(key)
    if (existing) {
      if (!existing.targets.some(row => row.id === target.id && row.kind === target.kind)) {
        existing.targets.push(target)
      }
    } else {
      const spellings = [...new Set([name, name.normalize('NFD')])].map(escapeRegex).join('|')
      groups.set(key, { pattern: new RegExp(`^(?:${spellings})`, 'iu'), targets: [target] })
    }
  }
  const names = [...groups].sort(([a], [b]) => b.length - a.length).map(([, candidate]) => candidate)
  return (text: string, at: number, ids: ReturnType<typeof chatMentionIds>) => {
    if (text[at] !== '@' || (at > 0 && !beforeName.test(text[at - 1]!))) return
    const suffix = text.slice(at + 1)
    for (const { pattern, targets } of names) {
      const label = pattern.exec(suffix)?.[0]
      if (!label) continue
      const right = suffix.slice(label.length)
      if (right && (!afterName.test(right) || attachedPunctuation.test(right))) continue
      const confirmed = targets.filter(target => ids[target.kind].has(target.id))
      const only = targets[0]!
      const target = confirmed.length === 1 ? confirmed[0]
        : targets.length === 1 && !ids[only.kind].size ? only : undefined
      return { label: '@' + label, target }
    }
  }
}
