import { DashboardAccessError, DashboardFetchError, DashboardNormalizeError } from '@nessie/dashboard'
import { formatZodIssues } from '@nessie/schemas'
import { z } from 'zod'
import type { ToolExecutionResult } from '../tool-types.js'

const explain = (error: unknown): string => {
  if (error instanceof DashboardAccessError) {
    return error.decision.reason === 'not_found'
      ? 'That dashboard does not exist, or you cannot reach it. Use dashboard_list to see what you can.'
      : 'You do not have permission to change that dashboard. Its owner can, or can grant you edit access.'
  }
  if (error instanceof DashboardFetchError) {
    return `The source could not be fetched (${error.code}).${error.detail ? ` ${error.detail}.` : ''}`
  }
  if (error instanceof DashboardNormalizeError) {
    return `The response did not match the declared columns (${error.code}).`
      + `${error.detail ? ` ${error.detail}.` : ''}`
      + ' Probe the endpoint again and declare the columns it actually returns.'
  }
  if (error instanceof z.ZodError) {
    const detail = formatZodIssues(error, { emptyPathLabel: 'definition', separator: ' — ' })
    return `That widget definition is not valid: ${detail}`
  }
  // Prisma P2023 — an id argument that is not a UUID at all (an empty string, a
  // title, a placeholder the model invented). Left alone it comes back as
  // "Invalid `prisma.dashboard.findFirst()` invocation: Inconsistent column
  // data: Error creating UUID", which names our query rather than the model's
  // mistake and reads as a crash, so the model retries the same call instead of
  // resolving the id.
  if ((error as { code?: unknown } | null)?.code === 'P2023') {
    return 'That is not a dashboard, widget or source id. Ids come from '
      + 'dashboard_list, dashboard_source_list or dashboard_read — never guess '
      + 'or reuse a title.'
  }
  const message = error instanceof Error ? error.message : 'unknown error'
  return message
}

/**
 * A tool never throws at the loop; it returns words. A refusal that reads as a
 * crash makes a model retry the same call, so every failure comes back as a
 * settled result explaining what to do instead.
 */
export const runDashboardAction = async (
  toolName: string,
  inputSummary: string,
  action: () => Promise<string>,
): Promise<ToolExecutionResult> => {
  try {
    return { inputSummary, outputPreview: await action(), toolName }
  } catch (error) {
    return { inputSummary, outputPreview: explain(error), toolName }
  }
}

