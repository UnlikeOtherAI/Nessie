import type {
  AgentTodoStatus,
  AgentTodoStepStatus,
  AgentTodoTemplateStatus,
} from '@nessie/schemas'

import type { PillTone } from '../../../primitives/Pill'
import i18n from '../../../../i18n/i18n'

export const todoStatusTone = (status: AgentTodoStatus): PillTone => {
  switch (status) {
    case 'completed':
      return 'success'
    case 'cancelled':
      return 'muted'
    case 'running':
      return 'accent'
    case 'open':
      return 'warning'
  }
}

export const templateStatusTone = (status: AgentTodoTemplateStatus): PillTone => {
  switch (status) {
    case 'active':
      return 'success'
    case 'draft':
      return 'warning'
    case 'archived':
      return 'muted'
  }
}

export const stepStatusTone = (status: AgentTodoStepStatus): PillTone => {
  switch (status) {
    case 'completed':
      return 'success'
    case 'failed':
      return 'danger'
    case 'skipped':
      return 'muted'
    case 'running':
      return 'accent'
    case 'pending':
      return 'warning'
  }
}

export const formatTodoTimestamp = (value: string): string =>
  new Date(value).toLocaleString(i18n.resolvedLanguage ?? i18n.language)
