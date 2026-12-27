import { ExecutorSessionCatalogQuerySchema, nativeSessionCatalogKey, type ExecutorSessionCatalog,
  type NativeSessionCatalogRow, type NativeSessionSource } from '@nessie/schemas'

/** Append within each source's order. No cross-app chronology or alias collapse. */
export const mergeSessionCatalogPages = (pages: readonly ExecutorSessionCatalog[]): ExecutorSessionCatalog['sections'] => {
  const sections = new Map<string, ExecutorSessionCatalog['sections'][number]>()
  for (const page of pages) for (const section of page.sections) {
    const previous = sections.get(section.source)
    if (section.availability !== 'reported' || previous?.availability !== 'reported') {
      sections.set(section.source, section)
      continue
    }
    const rows = new Map(previous.rows.map(row => [nativeSessionCatalogKey(row), row]))
    for (const row of section.rows) rows.set(nativeSessionCatalogKey(row), row)
    sections.set(section.source, { ...section, rows: [...rows.values()] })
  }
  return [...sections.values()]
}

type ReportedPage = { source: NativeSessionSource; cursor: string }
const cursorSchema = ExecutorSessionCatalogQuerySchema.innerType().shape.cursor.unwrap()

/** A repeated cursor ends just its source. Another application can still
 * have older sessions, even when it uses the same opaque cursor. */
export function nextSessionCatalogPage(pages: readonly ExecutorSessionCatalog[],
  requested: readonly (ReportedPage | undefined)[]): ReportedPage | undefined {
  for (const section of mergeSessionCatalogPages(pages)) {
    if (section.availability !== 'reported') continue
    const { source, nextCursor: cursor } = section
    if (!cursor || !cursorSchema.safeParse(cursor).success) continue
    if (!requested.some(param => param?.source === source && param.cursor === cursor)) return { source, cursor }
  }
  return undefined
}

/** Keep the existing detail route; the source is explicit and survives reload. */
export const sessionCatalogPath = (row: Pick<NativeSessionCatalogRow, 'executorId' | 'sessionId'>
  & { source: NativeSessionCatalogRow['source'] | 't3' },
  home: 'dev' | 'admin' = 'dev'): string => {
  const computer = encodeURIComponent(row.executorId)
  const session = encodeURIComponent(row.sessionId)
  const path = home === 'dev' ? `/dev/${computer}/${session}` : `/admin/computers/${computer}/sessions/${session}`
  return `${path}?source=${encodeURIComponent(row.source)}`
}
