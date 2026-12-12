const opaqueId = /^[A-Za-z0-9_.:-]{1,200}$/
const isOpaqueId = (value) => typeof value === 'string' && opaqueId.test(value)
const creditAmount = /^(?:0|[1-9]\d*)(?:\.\d+)?$/
const fail = (code) => { throw Object.assign(new Error(code), { code }) }
const timestamp = (value) => {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) fail('BILLING_TIMESTAMP_INVALID')
  return new Date(value).toISOString()
}
const invalid = () => fail('BILLING_PROJECTION_INVALID')

/** The UOA projection is read ephemerally; no profile, labels, funding data or raw body escapes. */
export const projectCustomerBilling = (capability, credits, previousScope) => {
  const scope = capability?.scope
  const subject = credits?.subject
  if (!scope || !subject || !['userId', 'organisationId', 'teamId'].every((key) =>
    isOpaqueId(scope[key]))
    || subject.user_id !== scope.userId || subject.organisation_id !== scope.organisationId
    || subject.team_id !== scope.teamId || !isOpaqueId(credits.credit_account_id)
    || !Array.isArray(credits.recent_entries) || credits.recent_entries.length > 500) invalid()
  if (previousScope && ['userId', 'organisationId', 'teamId'].some((key) => scope[key] !== previousScope[key])) {
    fail('BILLING_SELECTED_TEAM_CHANGED')
  }
  const entries = []
  for (const entry of credits.recent_entries) {
    if (entry?.service?.identifier !== 'nessie' || entry.kind !== 'usage_settlement' || entry.direction !== 'debit') continue
    const attribution = typeof entry.attribution === 'string' ? entry.attribution
      : entry.attribution?.kind === 'user'
        ? entry.attribution.user_id === scope.userId ? 'viewer' : 'other_user'
        : entry.attribution?.kind
    if (!['viewer', 'team_aggregate', 'unattributed', 'system'].includes(attribution)) continue
    if (!isOpaqueId(entry.id) || typeof entry.credits?.credits !== 'string' || !creditAmount.test(entry.credits.credits)) invalid()
    entries.push({ id: entry.id, occurredAt: timestamp(entry.occurred_at), kind: 'usage_settlement',
      direction: 'debit', service: 'nessie', credits: entry.credits.credits, attribution })
  }
  const settlement = credits.billing_status?.settlement_state
  if (settlement !== undefined && !['current', 'pending_reconciliation'].includes(settlement)) invalid()
  return { scope: { userId: scope.userId, organisationId: scope.organisationId, teamId: scope.teamId }, receipt: {
    generatedAt: timestamp(credits.generated_at), creditAccountId: credits.credit_account_id,
    selectedSubjectMatches: true, settlementState: settlement ?? 'unspecified', entries,
  } }
}

/** Ordinary authenticated UI reads only; no bearer extraction or custom authenticated fetch. */
export const readCustomerBillingThroughUi = async (page, origin, previousScope) => {
  const responseFor = (path) => page.waitForResponse((response) => new URL(response.url()).pathname === path
    && response.request().method() === 'GET').catch(() => null)
  const capability = responseFor('/api/v1/billing-platform/billing/capability')
  const credits = responseFor('/api/v1/billing-platform/billing/credits')
  await page.goto(`${origin}/admin/billing`, { waitUntil: 'domcontentloaded' })
  const [capabilityResponse, creditsResponse] = await Promise.all([capability, credits])
  if (capabilityResponse?.status() !== 200 || creditsResponse?.status() !== 200) fail('BILLING_READ_REFUSED')
  return projectCustomerBilling((await capabilityResponse.json()).data, (await creditsResponse.json()).data, previousScope)
}

export const newCustomerDebits = (baseline, current) => {
  if (baseline.creditAccountId !== current.creditAccountId) fail('BILLING_ACCOUNT_CHANGED')
  const before = new Set(baseline.entries.map((entry) => entry.id))
  return current.entries.filter((entry) => !before.has(entry.id)
    && Date.parse(entry.occurredAt) >= Date.parse(baseline.generatedAt))
}
