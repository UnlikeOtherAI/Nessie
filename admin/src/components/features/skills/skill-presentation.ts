import { TOOL_CATEGORIES } from '@nessie/schemas'
import type { TFunction } from 'i18next'

import type { ToolDescriptor } from '../../../lib/api-client'
import type { TokenInputOption } from '../../shared/TokenInput'

/**
 * How a skill's tool request is shown: an operation by the label its registry
 * entry carries, a `group:<id>` entry by its category's name. The ids are
 * data and never translated; the words around them are.
 */

const GROUP_PREFIX = 'group:'

export const skillToolLabel = (toolId: string, tools: readonly ToolDescriptor[], t: TFunction<'skills'>): string => {
  if (toolId.startsWith(GROUP_PREFIX)) {
    const categoryId = toolId.slice(GROUP_PREFIX.length)
    const category = TOOL_CATEGORIES.find((entry) => entry.id === categoryId)
    return t('tools.group', { label: category?.label ?? categoryId })
  }
  return tools.find((tool) => tool.id === toolId)?.label ?? toolId
}

/** Every operation this installation offers, then every category as a group. */
export const skillToolOptions = (tools: readonly ToolDescriptor[], t: TFunction<'skills'>): TokenInputOption[] => [
  ...[...tools]
    .sort((left, right) => left.label.localeCompare(right.label))
    .map((tool) => ({ id: tool.id, label: tool.label, title: tool.id })),
  ...TOOL_CATEGORIES.map((category) => ({
    id: `${GROUP_PREFIX}${category.id}`,
    label: t('tools.group', { label: category.label }),
    title: `${GROUP_PREFIX}${category.id}`,
  })),
]

/** One rule per line, blank lines and surrounding space dropped. */
export const parseRulesText = (text: string): string[] =>
  text.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((line) => line.length > 0)
