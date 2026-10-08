import type { NormalisedItem } from '@nessie/board-sources'
import type { BoardSourceFieldMapping } from '@nessie/schemas'

const PRIORITY_TOKENS = new Set(['low', 'medium', 'high', 'urgent'])

/**
 * The native task columns a field mapping may write. Plain values rather than
 * `Prisma.TaskUncheckedUpdateInput`, because the same object is spread into a
 * create as well as an update, and the update type also admits the
 * `{ set: … }` operation objects a create will not take.
 */
type MappedNativeFields = {
  storyPoints?: number | null
  title?: string
  detail?: string | null
  priority?: 'low' | 'medium' | 'high' | 'urgent'
  dueDate?: Date | null
}

type FieldTargets = {
  taskData: MappedNativeFields
  fieldValues: Record<string, unknown>
  /** The source maps the item's labels onto native project labels. */
  labels: boolean
}

export const applyFieldMappings = (
  item: NormalisedItem,
  mappings: BoardSourceFieldMapping[],
): FieldTargets => {
  const taskData: MappedNativeFields = {}
  const fieldValues: Record<string, unknown> = {}
  let labels = false

  for (const mapping of mappings) {
    // Fed from `item.labels`, not `item.fields.labels`: labels are first-class
    // on the item and carry their colour, which a field value cannot.
    if (mapping.target === 'native:labels') {
      labels = true
      continue
    }
    const raw = item.fields[mapping.externalKey]
    const mapped = mapping.valueMap
      ? Array.isArray(raw)
        ? raw.map((entry) => mapping.valueMap?.[String(entry)] ?? String(entry))
        : mapping.valueMap[String(raw)] ?? raw
      : raw

    switch (mapping.target) {
      case 'native:storyPoints':
        taskData.storyPoints = typeof mapped === 'number' ? Math.round(mapped) : null
        break
      case 'native:title':
        if (typeof mapped === 'string') taskData.title = mapped
        break
      case 'native:detail':
        taskData.detail = typeof mapped === 'string' ? mapped : null
        break
      case 'native:priority':
        if (typeof mapped === 'string' && PRIORITY_TOKENS.has(mapped)) {
          taskData.priority = mapped as MappedNativeFields['priority']
        }
        break
      case 'native:dueDate':
        taskData.dueDate =
          typeof mapped === 'string' ? new Date(`${mapped.slice(0, 10)}T00:00:00Z`) : null
        break
      default: {
        // `field:<definitionId>` — a custom field of this project.
        const definitionId = mapping.target.slice('field:'.length)
        if (mapped !== undefined) fieldValues[definitionId] = mapped ?? null
      }
    }
  }
  return { taskData, fieldValues, labels }
}

