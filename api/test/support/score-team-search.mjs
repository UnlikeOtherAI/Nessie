// The memory session's receipt scorer for the standalone Thoughts API, copied
// exactly as written in its casebook (Maxis memory casebook, R09/R13, doc
// 01bd29d3 version 62f50184). Do not edit the function body: a receipt scored
// here must score the same when Maxis rescores it.

export function scoreTeamSearch(key, receipt) {
  // The grader supplies key from the isolated seed and the allowed-only reference.
  // IDs and timestamps in receipts are strings. Read counters separately from the search response.
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const unique = ids => new Set(ids).size === ids.length
  const sorted = ids => [...ids].sort()
  const complete = (ids, expected) => unique(ids) && same(sorted(ids), sorted(expected))
  const validState = row => Number.isSafeInteger(row?.count) && row.count >= 0 &&
    Object.hasOwn(row, 'lastAccess') && (row.lastAccess === null || typeof row.lastAccess === 'string') &&
    typeof row.updated === 'string'
  const eligible = new Set(key.expected)
  if (!unique(key.expected) || !unique(key.census) || !key.expected.every(id => key.census.includes(id))) {
    throw Error('Invalid frozen key')
  }
  if (!receipt) return 'INCONCLUSIVE'
  let incomplete = false
  for (const [field, ordered] of [['returned', true], ['loggedThoughtIds', false]]) {
    const ids = receipt[field]
    if (!Array.isArray(ids)) incomplete = true
    else if (ordered ? !same(ids, key.expected) : !complete(ids, key.expected)) return 'FAIL'
  }
  for (const state of [receipt.before, receipt.after]) {
    if (!state || !complete(Object.keys(state), key.census)) incomplete = true
  }
  for (const id of key.census) {
    const a = receipt.before?.[id], b = receipt.after?.[id]
    if (!validState(a) || !validState(b)) { incomplete = true; continue }
    if (eligible.has(id)) {
      if (b.count !== a.count + 1 || !b.lastAccess) return 'FAIL'
    } else if (b.count !== a.count || b.lastAccess !== a.lastAccess || b.updated !== a.updated) return 'FAIL'
  }
  return incomplete ? 'INCONCLUSIVE' : 'PASS'
}
