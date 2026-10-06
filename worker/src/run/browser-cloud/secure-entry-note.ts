/**
 * What a card's state note says about a password a person typed for a page
 * (docs/plans/2026-10-05-finance-agent/handoff-and-secure-entry.md): where it
 * goes and the fill id the continuation enters it by. The card press wrote
 * these facts to `AgentCard.secretOutcomes` — never the value, its length or a
 * prefix — so this line is all a model ever learns of it.
 */
export const secureEntryNotes = (secretOutcomes: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(secretOutcomes).flatMap(([key, outcome]) => {
    const entry = (outcome ?? {}) as { fillId?: unknown; kind?: unknown; origin?: unknown }
    if (entry.kind !== 'browser_field' || typeof entry.fillId !== 'string' || typeof entry.origin !== 'string') {
      return []
    }
    return [[
      key,
      `provided for ${entry.origin}, fill id ${entry.fillId} — enter it with browser_secret_fill `
        + '(you never receive the value)',
    ]]
  }))
