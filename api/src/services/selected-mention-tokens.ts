/** A selected ID disambiguates a name in the post. Each distinct recipient
 * needs a separate, complete mention of their current directory name. */
export function bindSelectedMentionUserIds(
  content: string,
  selectedIds: readonly string[],
  people: readonly { id: string; displayName: string | null }[],
): string[] {
  const selected = new Set(selectedIds)
  const directoryNames = new Set<string>()
  const recipientsByName = new Map<string, string[]>()
  for (const person of people) {
    if (!person.displayName) continue
    const name = person.displayName.toLowerCase()
    directoryNames.add(name)
    if (selected.has(person.id)) {
      const recipients = recipientsByName.get(name) ?? []
      recipients.push(person.id)
      recipientsByName.set(name, recipients)
    }
  }
  if (!recipientsByName.size) return []

  // Match longest first across the directory: @Alex Smith cannot be used
  // as evidence for @Alex. Count each span once, even if a label contains @.
  const lengths = [...new Set(Array.from(directoryNames, name => name.length))].sort((a, b) => b - a)
  const text = content.toLowerCase()
  const starts = /(?<![\p{L}\p{M}\p{N}_@])@/gu
  const occurrences = new Map<string, number>()
  while (starts.exec(text)) {
    const start = starts.lastIndex
    for (const length of lengths) {
      const end = start + length
      if (end > text.length) continue
      const name = text.slice(start, end)
      if (!directoryNames.has(name) || /^[\p{L}\p{M}\p{N}_]/u.test(text.slice(end))) continue
      occurrences.set(name, (occurrences.get(name) ?? 0) + 1)
      starts.lastIndex = end
      break
    }
  }

  const bound = new Set<string>()
  for (const [name, recipients] of recipientsByName) {
    if ((occurrences.get(name) ?? 0) >= recipients.length) {
      for (const id of recipients) bound.add(id)
    }
  }
  return [...selected].filter(id => bound.has(id))
}
