export const original = 'Original model output. Česká část.'
export const expectedNotice = (notice, catalog, locale) => {
  const copy = catalog.runNotice
  const fill = (key, parameters = {}) => Object.entries(parameters).reduce(
    (text, [name, value]) => text.replaceAll(`{{${name}}}`, String(value)), copy[key],
  )
  let suffix
  if (notice.key === 'budget') {
    const continuation = notice.continuation === 'auto' ? fill('continueAuto', { part: notice.part })
      : copy[notice.continuation === 'reply' ? 'continueReply' : notice.partial ? 'continuePartial' : 'continueEmpty']
    const value = { iteration_limit: notice.iterations, tool_call_limit: notice.toolCalls,
      time_limit: notice.seconds, token_limit: notice.tokens }[notice.reason]
    suffix = notice.reason === 'root_allowance' ? `⚠️ ${catalog.agentFailure.root_allowance_exhausted}`
      : notice.reason === 'org_budget_blocked' ? fill(notice.partial ? 'orgPartial' : 'orgEmpty', { continuation })
        : fill(notice.partial ? 'budgetPartial' : 'budgetEmpty', {
          continuation, limit: fill(notice.reason, { count: value?.toLocaleString(locale) }),
        })
  } else if (notice.key === 'paused') {
    suffix = fill(notice.partial ? 'pausePartial' : 'pauseEmpty', {
      continuation: copy[notice.continuable ? 'pauseContinue' : 'pauseRestart'],
    })
  } else if (notice.key === 'cancelled') suffix = copy[notice.partial ? 'cancelPartial' : 'cancelEmpty']
  else suffix = fill({ approval_tool: 'approvalTool', approval_review: 'approvalReview',
    approval_review_unavailable: 'approvalReviewUnavailable', approval_review_unreliable: 'approvalReviewUnreliable',
    approval_ticket: 'approvalTicket', access: 'access', deepcrm_approval: 'deepcrmApproval',
    deepcrm_confirm: 'deepcrmConfirm' }[notice.key], notice)
  return { plain: notice.partial ? `${original}\n\n${suffix}` : suffix,
    markdown: notice.partial ? `${original}\n\n_${suffix}_` : suffix }
}
