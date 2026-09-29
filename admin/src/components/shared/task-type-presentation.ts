import type { TFunction } from 'i18next'
import type { TaskTypeSummary } from '@nessie/schemas'

/**
 * A type's name as this viewer reads it. A seeded type nobody renamed keeps
 * its `systemNameKey` and is translated; any other name is a person's own
 * word and is shown as they wrote it — the `projectBoardName` rule.
 */
export const taskTypeName = (
  type: Pick<TaskTypeSummary, 'name' | 'systemNameKey'>,
  t: TFunction<'projects'>,
): string => (type.systemNameKey ? t(`taskTypes.system.${type.systemNameKey}`) : type.name)
