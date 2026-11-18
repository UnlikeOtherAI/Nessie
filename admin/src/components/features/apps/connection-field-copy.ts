import { ApiClientError } from '@nessie/client-core'
import {
  parseConnectionFieldValues,
  type ConnectionField,
  type ConnectionFieldIssue,
  type ConnectionFieldValues,
} from '@nessie/schemas'

import { appText } from '../../../i18n/apps'

/**
 * The words for an app's connection fields. A field's kind decides its label,
 * help and refusal (`apps:fields.<kind>`), so no definition carries text for a
 * person and every admin language says the same thing.
 */

export const connectionFieldLabel = (field: ConnectionField, appName: string): string => {
  const label = appText(`fields.${field.kind}.label`, { app: appName })
  return field.required ? label : appText('fields.optional', { label })
}

export const connectionFieldHelp = (field: ConnectionField, appName: string): string =>
  appText(`fields.${field.kind}.help`, { app: appName, example: field.example })

const issueText = (field: ConnectionField | undefined, issue: ConnectionFieldIssue, appName: string): string =>
  issue.code === 'required' ? appText('fields.required')
    : issue.code === 'unreachable' ? appText('fields.unreachable')
      : issue.code === 'different' ? appText('fields.different', { app: appName })
        : field ? appText(`fields.${field.kind}.invalid`, { app: appName, example: field.example })
          : appText('fields.unknown')

const errorsFor = (
  fields: readonly ConnectionField[],
  issues: readonly ConnectionFieldIssue[],
  appName: string,
): Record<string, string> => Object.fromEntries(issues
  // An address another connection already holds is one fact about every field: said once, under the first.
  .filter((issue, index) => issue.code !== 'different'
    || issues.findIndex((other) => other.code === 'different') === index)
  .map((issue) => [issue.key, issueText(fields.find((field) => field.key === issue.key), issue, appName)]))

/** Check the typed values before sending them; the server checks them again. */
export const checkConnectionFields = (
  fields: readonly ConnectionField[],
  typed: Readonly<Record<string, string>>,
  appName: string,
): { values: ConnectionFieldValues; errors: Record<string, string> } => {
  const present = Object.fromEntries(fields.map((field) => [field.key, typed[field.key] ?? '']))
  const parsed = parseConnectionFieldValues(fields, present)
  return parsed.success
    ? { values: parsed.values, errors: {} }
    : { values: {}, errors: errorsFor(fields, parsed.issues, appName) }
}

/** The server's refusal of the fields, keyed by field, or null when the error is about something else. */
export const connectionFieldErrorsFrom = (
  error: unknown,
  fields: readonly ConnectionField[],
  appName: string,
): Record<string, string> | null => {
  if (!(error instanceof ApiClientError) || error.code !== 'CONNECTION_FIELDS_INVALID') return null
  const details = error.details as { connectionFields?: ConnectionFieldIssue[] } | undefined
  const issues = (details?.connectionFields ?? []).filter((issue) => fields.some((field) => field.key === issue.key))
  return issues.length ? errorsFor(fields, issues, appName) : null
}
