import { readFileSync } from 'node:fs'
import { AgentFailureNoticeKeySchema } from '@nessie/schemas'
import { failureNoticeKeyForReason as noticeKey } from './error-classification.js'

const catalog = JSON.parse(readFileSync(
  new URL('../../../admin/src/i18n/locales/en-GB/channels.json', import.meta.url), 'utf8',
)) as { agentFailure: Record<string, string> }
export const userMessageForFailureReason = (reason: Parameters<typeof noticeKey>[0], context?:
  NonNullable<Parameters<typeof noticeKey>[1]> & { provider?: string; model?: string }): string => {
  const key = AgentFailureNoticeKeySchema.parse(noticeKey(reason, context))
  return catalog.agentFailure[key]!
    .replace('{{providerDetail}}', context?.provider ? ` (${context.provider})` : '')
    .replace('{{modelDetail}}', context?.model ? ` \`${context.model}\`` : '')
}
