import type { TaskSetSource } from '@nessie/schemas'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { taskSetSourceFormat } from '../../../navigation/task-sets'

export const taskSetFormats: TaskSetSource['format'][] = ['csv', 'tsv', 'xlsx', 'sqlite', 'json', 'jsonl']

export function documentSource(page: KnowledgePageRecord): TaskSetSource | undefined {
  if (!page.latestVersion) return
  const format = page.kind === 'spreadsheet' ? 'xlsx' : taskSetSourceFormat(page.title) ?? 'csv'
  return { kind: 'document', pageId: page.id, versionId: page.latestVersion.id, format, selection: {} }
}
