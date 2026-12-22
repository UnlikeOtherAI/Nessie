// The installed Finance pages read the API directly. Keep the fixture local to one server run.
export function adminFinance(identity) {
  const stats = { accepted: false, premature: 0, banks: 0, labels: 0 }
  const checks = ['notFinancialService', 'userResponsibleForVerificationAndFiling',
    'aiMakesMistakesHumanReviewRequired', 'liabilityLimitsAccepted']
  const version = 'fixture-1'
  const contentSha256 = 'a'.repeat(64)
  function respond({ request, fulfill }) {
    const { pathname, searchParams } = new URL(request().url())
    if (!pathname.startsWith('/api/v1/finance/')) return
    const result = data => fulfill({ json: { data } })
    const refuse = () => fulfill({ status: 403, json: { error: { code: 'FORBIDDEN' } } })
    if (pathname === '/api/v1/finance/terms/status') {
      return result({ accepted: stats.accepted, currentVersion: version, termsContentSha256: contentSha256,
        acceptedVersion: stats.accepted ? version : null,
        acceptedAt: stats.accepted ? '2026-12-22T00:00:00Z' : null,
        acceptanceId: stats.accepted ? '88a2674a-ff05-459d-a845-b8a11ef757fb' : null,
        acceptanceDigestSha256: stats.accepted ? 'b'.repeat(64) : null,
        document: { version, language: searchParams.get('locale'), contentSha256, effectiveDate: '2026-12-22',
          topSummary: 'Test terms for the local Finance demo.',
          clauses: [{ id: 'sample', jurisdiction: 'general', heading: 'Sample team',
            body: 'This demo uses fictional accounts.' }] } })
    }
    if (pathname === '/api/v1/finance/terms/accept') {
      const input = request().postDataJSON()
      if (request().method() !== 'POST' || input?.termsVersion !== version ||
          input.termsContentSha256 !== contentSha256 || input.scrolledToEnd !== true ||
          !checks.every(key => input.acknowledgements?.[key] === true)) return refuse()
      stats.accepted = true
      return result({ accepted: true })
    }
    if (!stats.accepted) { stats.premature++; return refuse() }
    const scope = { teamId: identity.teamId, organizationId: identity.organizationId }
    if (pathname === '/api/v1/finance/bank-connections') {
      stats.banks++
      return result({ ...scope, providers: [], connections: [], canLink: false, canDisconnect: false })
    }
    if (pathname === '/api/v1/finance/cash/labels') {
      stats.labels++
      return result({ ...scope, labels: [], write: false })
    }
    return refuse()
  }
  return { respond, stats }
}
