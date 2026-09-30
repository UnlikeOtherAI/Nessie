/** A structural key for an explicit human label; this never infers column meaning. */
export const newImportPropertyKey = (label: string, column: number): string => {
  const slug = label.trim().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
  if (/^[a-z]/.test(slug)) return slug.length > 1 ? slug.slice(0, 63) : `${slug}_field`
  let hash = 2166136261
  for (const character of label) hash = Math.imul(hash ^ (character.codePointAt(0) ?? 0), 16777619)
  return `field_${column + 1}_${(hash >>> 0).toString(16)}`
}
