const normalizeSearchLine = (text: string): string =>
  text.trim().replace(/\s+/g, ' ').toLowerCase()

/**
 * Lexical search hits on an entity's own title or name often echo that exact
 * title back as the snippet passage. Suppress the second line when it adds no
 * information beyond the title already rendered above it.
 */
export const shouldShowSearchPassage = (
  title: string,
  passageText: string | null | undefined,
): boolean => {
  if (!passageText) return false
  const normalizedPassage = normalizeSearchLine(passageText)
  if (!normalizedPassage) return false
  return normalizedPassage !== normalizeSearchLine(title)
}
