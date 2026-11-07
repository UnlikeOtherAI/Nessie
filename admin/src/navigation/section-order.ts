/** Keep newly introduced sections reachable without changing a person's saved choices. */
export const orderedNavigation = <T extends { id: string }>(
  items: readonly T[], order: readonly string[] = [],
): T[] => {
  const byId = new Map(items.map(item => [item.id, item]))
  const result: T[] = []
  for (const id of [...order, ...items.map(item => item.id)]) {
    const item = byId.get(id)
    if (item) { result.push(item); byId.delete(id) }
  }
  return result
}
