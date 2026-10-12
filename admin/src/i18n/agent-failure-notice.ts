import { readAgentFailureNotice } from '@nessie/schemas'
import i18n from './i18n'

/** Authored/model text is data; only a structural server notice is translated. */
export const agentMessageDisplayText = (message: {
  content: string; metadata?: unknown; role?: string;
}): string => {
  if (message.role && message.role !== 'assistant') return message.content
  const notice = readAgentFailureNotice(message.metadata)
  if (notice) return i18n.t(`agentFailure.${notice.key}`, {
    ns: 'channels',
    providerDetail: notice.provider ? ` (${notice.provider})` : '',
    modelDetail: notice.model ? ` \`${notice.model}\`` : '',
  })
  return message.content
}
