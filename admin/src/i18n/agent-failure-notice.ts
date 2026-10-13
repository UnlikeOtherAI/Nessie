import {
  isPersonAuthoredMessageMetadata, readCommercialNotice, readAgentMessageNoticeForMessage, type AgentRunNotice,
} from '@nessie/schemas'
import i18n from './i18n'
import { commercialNoticeText } from './commercial-notice'

/** Authored/model text is data; only a structural server notice is translated. */
export const agentMessageDisplayText = (message: {
  content: string; metadata?: unknown; role?: string;
}): string => {
  const commercial = (message.role ?? 'assistant') === 'assistant'
    && !isPersonAuthoredMessageMetadata(message.metadata) ? readCommercialNotice(message.metadata) : null
  if (commercial) return `${commercialNoticeText(commercial, i18n.t.bind(i18n),
    i18n.resolvedLanguage ?? i18n.language)}\n\n[${i18n.t('commercial.openBilling', { ns: 'billing' })}]`
    + `(${commercial.recoveryPath})`
  const notice = readAgentMessageNoticeForMessage({ ...message, role: message.role ?? 'assistant' })
  if (notice && 'version' in notice) {
    const text = runNoticeText(notice)
    return notice.partial ? `${message.content}\n\n_${text}_` : text
  }
  if (notice) return i18n.t(`agentFailure.${notice.key}`, {
    ns: 'channels',
    providerDetail: notice.provider ? ` (${notice.provider})` : '',
    modelDetail: notice.model ? ` \`${notice.model}\`` : '',
    // `work_idle`: who stopped waiting, on what, and the idle limit in minutes.
    agent: notice.agent ?? '',
    subject: notice.subject ?? '',
    ...(notice.minutes === undefined ? {} : { count: notice.minutes }),
  })
  return message.content
}

const runNoticeText = (notice: AgentRunNotice): string => {
  const t = (key: string, parameters: Record<string, string | number> = {}) =>
    i18n.t(`runNotice.${key}`, { ns: 'channels', ...parameters })
  const number = (value: number) => value.toLocaleString(i18n.resolvedLanguage ?? i18n.language)
  switch (notice.key) {
    case 'cancelled': return t(notice.partial ? 'cancelPartial' : 'cancelEmpty')
    case 'paused': return t(notice.partial ? 'pausePartial' : 'pauseEmpty', {
      continuation: t(notice.continuable ? 'pauseContinue' : 'pauseRestart'),
    })
    case 'approval_tool': return t('approvalTool', { toolName: notice.toolName })
    case 'approval_review': return t('approvalReview', { toolName: notice.toolName, reason: notice.reason })
    case 'approval_review_unavailable': return t('approvalReviewUnavailable', { toolName: notice.toolName })
    case 'approval_review_unreliable': return t('approvalReviewUnreliable', { toolName: notice.toolName })
    case 'approval_ticket': return t('approvalTicket')
    case 'deepcrm_approval': return t('deepcrmApproval', { toolName: notice.toolName })
    case 'deepcrm_confirm': return t('deepcrmConfirm', { toolName: notice.toolName })
    case 'access': return t('access', { resourceRef: notice.resourceRef, operation: notice.operation })
    case 'budget': {
      if (notice.reason === 'root_allowance') return `⚠️ ${i18n.t(
        `agentFailure.${notice.rootInputAllowanceDenied ? 'root_input_allowance' : 'root_allowance_exhausted'}`,
        { ns: 'channels' },
      )}`
      const continuation = notice.continuation === 'auto'
        ? t('continueAuto', { part: number(notice.part ?? 1) })
        : t(notice.continuation === 'reply' ? 'continueReply' : notice.partial ? 'continuePartial' : 'continueEmpty')
      if (notice.reason === 'org_budget_blocked') return t(notice.partial ? 'orgPartial' : 'orgEmpty', { continuation })
      const count = notice.reason === 'iteration_limit' ? notice.iterations
        : notice.reason === 'tool_call_limit' ? notice.toolCalls
          : notice.reason === 'time_limit' ? notice.seconds : notice.tokens
      return t(notice.partial ? 'budgetPartial' : 'budgetEmpty', {
        continuation, limit: t(notice.reason, { count: number(count) }),
      })
    }
  }
}
