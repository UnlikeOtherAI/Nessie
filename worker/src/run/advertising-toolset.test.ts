import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import test from 'node:test'
import { advertisingBudgetSource, AuthorizedActionContextSchema, captureActorAuthorityReference, type RunExecuteJobPayload } from '@nessie/schemas'
import { deepCrmArgumentsSha256, type safeFetch } from '@nessie/runtime'
import { advertisingToolset } from './advertising-toolset.js'
import type { ExecutionDependencies, RunContext } from './execute/types.js'
import { ADGOES_MCP } from './advertising-transport.js'

test('a durable specialist discovers only enabled operations and rechecks the selected team and policy for every call', async () => {
  const org = randomUUID(), team = randomUUID(), user = randomUUID(), agent = randomUUID()
  const proof = { subject: user, tokenVersion: 2, organizationId: 'uoa-org', teamId: 'uoa-team', assuranceCredentialId: randomUUID() }
  const requester = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user, roles: ['member'] },
    tenant: { organizationId: org, teamId: team }, actionContext: { requestId: 'assignment', purpose: 'agent.specialist_delegation',
      effectiveUserId: user, uoaIdentity: proof } })
  const context = { originalHumanActor: captureActorAuthorityReference(requester),
    assertHumanAuthority: async () => undefined,
    agent: { id: agent, teamId: team }, channel: { organizationId: org, owningTeamId: team },
    run: { id: randomUUID() } } as unknown as RunContext
  const payload = { actorContext: requester, interactive: false } as RunExecuteJobPayload
  const policy: Record<string, boolean> = { adgoes_project_get: false }
  let admitted = true
  let savedHandoff: unknown
  const authorizedRow = { advertisingHandoffOwner: user, advertisingHandoffProjectId: '' }
  const deps = { prisma: {
    approvalRequest: { findFirst: async () => ({ context: authorizedRow }),
      updateMany: async (input: unknown) => { savedHandoff = input; return { count: 1 } } },
    agent: { findFirst: async () => ({ toolPolicy: policy }) },
    team: { findFirst: async () => ({ externalOrgId: proof.organizationId, externalTeamId: proof.teamId }),
      findMany: async () => admitted ? [{ id: team }] : [] },
    organization: { findUnique: async () => ({ externalOrgId: proof.organizationId }) },
    user: { findUnique: async () => ({ uoaSub: user }) } }, uoaAssuranceResolver: async () => 'scoped-test-reference' } as unknown as ExecutionDependencies
  const expected = ['adgoes_platform_accounts_list', 'adgoes_deployment_get', 'adgoes_provider_capabilities', 'adgoes_ad_get', 'adgoes_deployment_set_status', 'adgoes_deploy_paused_ad', 'adgoes_budget_ledger',
    'adgoes_asset_upload_begin', 'adgoes_asset_get', 'adgoes_assets_list', 'adgoes_creative_update',
    'adgoes_platform_account_connect', 'adgoes_team_alerts_list', 'adgoes_team_alert_acknowledge',
    'adgoes_team_audit_decisions_list', 'adgoes_team_audit_decision_get', 'adgoes_campaign_update', 'adgoes_campaign_get']
  const methods: string[] = []
  const projectId = randomUUID(), campaignId = randomUUID(), adId = randomUUID()
  const campaign = { project_id: projectId, id: campaignId, updated_at: '2026-11-30T12:00:00.000Z', status: 'DRAFT' }
  const receipt = { status: 'PAUSED', variant_id: adId, daily_budget: '5.50', maximum_amount: '11', billing_days: 2,
    account_id: 'acct', platform: 'META', currency: 'EUR', time_zone: 'Europe/Prague', updated_at: '2026-11-30T14:00:00Z',
    start_at: '2026-12-01T12:00:00Z', end_at: '2026-12-02T14:00:00Z' }
  const activation = { projectId, campaignId, adId, platform: 'meta', accountId: 'acct', status: 'ACTIVE', confirm: true,
    expectedCurrency: 'EUR', expectedTimeZone: 'Europe/Prague', expectedDailyBudget: 5.5,
    expectedStartAt: receipt.start_at, expectedEndAt: receipt.end_at,
    expectedMaximumAmount: 11, expectedUpdatedAt: receipt.updated_at }
  const account = { platform: 'META', accountId: 'acct', currency: 'EUR', timeZone: 'Europe/Prague' }
  let revokeAfterInitialized = false
  let submitted: unknown
  const creative = { id: adId, status: 'APPROVED', platform: 'META', updatedAt: receipt.updated_at,
    image_url: 'https://assets.example/reviewed.webp', headlines: ['Reviewed ad'], targetingStatus: 'APPROVED',
    effectiveTargeting: { market: 'CZ' }, targetingUpdatedAt: receipt.updated_at }
  const assetId = randomUUID()
  const asset = { id: assetId, name: 'spring.jpg', kind: 'IMAGE', mimeType: 'image/jpeg', sha256: 'f'.repeat(64),
    size: 1024, width: 50, height: 40, createdAt: receipt.updated_at }
  let uploadResponse: Record<string, unknown> = { kind: 'human_upload', url: 'https://app.adgoes.live/assets?projectId=' + projectId }
  const authorize = 'https://provider.example/authorize?state=test'
  const teamAlert = { id: randomUUID(), project_id: projectId, campaign_id: campaignId, title: 'Review delivery',
    is_resolved: false }
  const decision = { id: randomUUID(), campaign_id: campaignId }
  const signedReservations: number[] = []
  let conflictMode: 'http' | 'tool' = 'http'
  const send: typeof safeFetch = async (url, init) => {
    if (String(url) !== ADGOES_MCP) {
      const token = 'test.' + Buffer.from(JSON.stringify({ jti: 'proof', tv: 2 })).toString('base64url') + '.sig'
      return Response.json({ access_token: token })
    }
    const { id, method, params } = JSON.parse(String(init?.body))
    methods.push(method)
    if (method === 'notifications/initialized') {
      if (revokeAfterInitialized) policy.adgoes_platform_accounts_list = false
      return new Response(null, { status: 202 })
    }
    if (method === 'tools/call') submitted = params
    if (method === 'tools/call' && params.name === 'adgoes_campaign_update') {
      const signed = new Headers(init?.headers).get('X-Nessie-Context')!.split('.')[1]!
      const bound = JSON.parse(Buffer.from(signed, 'base64url').toString())
      assert.equal(bound.approved, true)
      assert.equal(bound.args_sha256, deepCrmArgumentsSha256(params.arguments))
      return new Response(null, { status: 409 })
    }
    if (method === 'tools/call' && params.name === 'adgoes_deployment_set_status' && params.arguments.platform === 'amazon') {
      return conflictMode === 'http' ? new Response(null, { status: 409 }) : Response.json({ jsonrpc: '2.0', id,
        result: { isError: true, content: [{ type: 'text', text: 'Review the current provider budget policy, possible overdelivery and reservation' }] } })
    }
    if (method === 'tools/call' && params.name === 'adgoes_deploy_paused_ad') {
      const signed = new Headers(init?.headers).get('X-Nessie-Context')!.split('.')[1]!
      const bound = JSON.parse(Buffer.from(signed, 'base64url').toString())
      assert.equal(bound.approved, true)
      assert.equal(bound.args_sha256, deepCrmArgumentsSha256(params.arguments))
      signedReservations.push(params.arguments.expectedReservationAmount)
    }
    if (method === 'tools/call' && params.name.startsWith('adgoes_team_')) {
      const signed = new Headers(init?.headers).get('X-Nessie-Context')!.split('.')[1]!
      const bound = JSON.parse(Buffer.from(signed, 'base64url').toString())
      assert.equal(bound.sub, proof.subject)
      assert.equal(bound.orgId, proof.organizationId)
      assert.equal(bound.teamId, proof.teamId)
      assert.equal(bound.projectId, undefined)
      assert.equal(bound.tool, params.name)
      assert.equal(bound.approved, params.name === 'adgoes_team_alert_acknowledge' ? true : undefined)
      if (bound.approved) teamAlert.is_resolved = true
    }
    const tools = [...expected, 'adgoes_project_get', 'adgoes_unknown'].map(name => ({ name,
      inputSchema: { type: 'object' }, annotations: { readOnlyHint: !['adgoes_deploy_paused_ad', 'adgoes_deployment_set_status'].includes(name) } }))
    const values: Record<string, unknown> = {
      adgoes_campaign_get: campaign,
      adgoes_ad_get: creative, adgoes_project_get: { id: projectId }, adgoes_platform_accounts_list: [account],
      adgoes_asset_get: asset, adgoes_assets_list: [asset], adgoes_asset_upload_begin: uploadResponse,
      adgoes_platform_account_connect: { authorizationUrl: authorize },
      adgoes_team_alerts_list: { alerts: [teamAlert] },
      adgoes_team_alert_acknowledge: { id: teamAlert.id, is_resolved: true, resolved_at: new Date().toISOString() },
      adgoes_team_audit_decisions_list: { decisions: [decision] }, adgoes_team_audit_decision_get: decision,
    }
    const result = method === 'initialize' ? { protocolVersion: '2025-06-18', serverInfo: { name: 'adgoes', version: '1' }, capabilities: { tools: {} } }
      : method === 'tools/list' ? { tools } : { content: [{ type: 'text', text: JSON.stringify(values[params?.name] ?? receipt) }] }
    return Response.json({ jsonrpc: '2.0', id, result })
  }
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const network = { settings: { authBaseUrl: 'https://issuer.example', clientSecret: 'fixture',
    configUrl: 'https://nessie.example/config', sourceDomain: 'nessie.example', kid: 'test',
    privateKeyPem: key.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }, send,
    membership: { resolveHost: async () => ['8.8.8.8'] as never, fetchImpl: (async () =>
      Response.json({ org: { org_id: proof.organizationId, org_role: 'member', teams: [proof.teamId],
        team_roles: { [proof.teamId]: 'member' } } })) as never } }
  const set = await advertisingToolset(deps, context, payload, network)
  assert.deepEqual(set.entries.map(row => row.exposedName).sort(), [...expected].sort())
  const campaignReview = set.entries.find(row => row.exposedName === 'adgoes_campaign_update')!.readAdvertisingReview!
  const briefEdit = { projectId, campaignId, expectedUpdatedAt: campaign.updated_at, valueProposition: 'New brief' }
  assert.deepEqual(await campaignReview(briefEdit, 'campaign-review'), { advertisingCampaignRevision: campaign.updated_at })
  assert.deepEqual(submitted, { name: 'adgoes_campaign_get', arguments: { projectId, campaignId } })
  assert.equal(await campaignReview({ ...briefEdit, projectId: randomUUID() }, 'wrong-client'), null)
  campaign.updated_at = '2026-11-30T12:00:00.001Z'
  assert.equal(await campaignReview(briefEdit, 'stale-brief'), null)
  const stale = await set.dispatch('adgoes_campaign_update', briefEdit, 'raced-campaign', undefined, true)
  assert.equal(stale.success, false)
  assert.match(stale.output, /current campaign revision/)
  assert.deepEqual(submitted, { name: 'adgoes_campaign_update', arguments: briefEdit })
  const ack = 'adgoes_team_alert_acknowledge'
  const ackArgs = { alertId: teamAlert.id }
  const entry = set.entries.find(row => row.exposedName === ack)!
  assert.equal(entry.advertisingApproverId, user)
  assert.equal((await set.dispatch(ack, ackArgs, 'unapproved')).success, false)
  const audit = 'adgoes_team_audit_decision_get'
  for (const scoped of [ack, audit, 'adgoes_team_alerts_list', 'adgoes_team_audit_decisions_list']) {
    assert.equal((await set.dispatch(scoped, { projectId }, 'escape', undefined, true)).success, false)
  }
  assert.match((await set.dispatch('adgoes_team_audit_decisions_list', {}, 'team-audit')).output, new RegExp(decision.id))
  assert.equal((await set.dispatch(audit, { decisionId: decision.id }, 'team-decision')).success, true)
  assert.deepEqual(submitted, { name: audit, arguments: { decisionId: decision.id } })
  policy[audit] = false
  assert.equal((await set.dispatch(audit, { decisionId: decision.id }, 'revoked-team-decision')).success, false)
  delete policy[audit]
  assert.deepEqual(await entry.readAdvertisingReview!(ackArgs, 'alert-review'), {
    advertisingAlert: teamAlert.title, advertisingClient: projectId, advertisingCampaign: campaignId })
  assert.equal((await set.dispatch(ack, ackArgs, 'approved-alert', undefined, true)).success, true)
  assert.deepEqual(submitted, { name: 'adgoes_team_alerts_list', arguments: { alertId: teamAlert.id, is_resolved: 'true' } })
  const activationEntry = set.entries.find(row => row.exposedName === 'adgoes_deployment_set_status')!
  const { expectedMaximumAmount: reservation, ...native } = activation
  const offer = { version: 1, mode: 'PROVIDER_AVERAGE_DAILY', policyId: 'AMAZON_SP_DAILY_V1',
    platform: 'amazon', accountId: native.accountId, providerCampaignId: 'provider-ad', receiptRevision: native.expectedUpdatedAt,
    currentDailyBudget: native.expectedDailyBudget, dailyBudget: native.expectedDailyBudget,
    currency: native.expectedCurrency, timeZone: native.expectedTimeZone,
    startAt: native.expectedStartAt, endAt: native.expectedEndAt,
    billingPeriod: 'CALENDAR_MONTH', aggregateRule: 'AVERAGE_DAILY_TIMES_DAYS_IN_MONTH', verifiedBillingPeriodLimit: null,
    providerFlightHardCap: null, localReservationAmount: reservation, sourceUrl: advertisingBudgetSource.amazon,
    overdelivery: { basis: 'UNUSED_DAILY_BUDGET', maximumAdditionalPercent: 25 } }
  for (const mode of ['http', 'tool'] as const) {
    conflictMode = mode
    const rejected = await set.dispatch('adgoes_deployment_set_status', { ...native, platform: 'amazon',
      expectedBudgetTerms: offer }, 'terms-conflict', undefined, true)
    assert.equal(rejected.success, false)
    assert.match(rejected.output, /original requester to review a new approval/)
  }
  assert.equal(activationEntry.advertisingApproverId, user)
  const verify = activationEntry.verifyAdvertisingReceipt!
  assert.equal(await verify(activation, 'consent'), true)
  assert.deepEqual(submitted, { name: 'adgoes_deployment_get', arguments: { projectId, campaignId, adId } })
  assert.equal(await verify({ ...activation, expectedUpdatedAt: '2026-11-30T15:00:00Z' }, 'stale'), false)
  policy.adgoes_deployment_get = false
  assert.equal(await verify(activation, 'revoked-receipt'), false)
  delete policy.adgoes_deployment_get
  receipt.status = 'NEEDS_RECONCILIATION'
  const partial = await set.dispatch('adgoes_deployment_set_status', { projectId, campaignId, adId,
    platform: 'meta', accountId: 'acct', status: 'PAUSED', confirm: true, expectedUpdatedAt: receipt.updated_at }, 'pause', undefined, true)
  assert.equal(partial.success, false)
  assert.match(partial.output, /unresolved.*NEEDS_RECONCILIATION/)
  const readBack = await set.dispatch('adgoes_deployment_get', { projectId, campaignId, adId }, 'read-back')
  assert.equal(readBack.success, true)
  assert.match(readBack.output, /NEEDS_RECONCILIATION/)
  const review = set.entries.find(entry => entry.exposedName === 'adgoes_deploy_paused_ad')!.readAdvertisingReview!
  const proposed = { ...activation, dailyBudget: 10, startAt: receipt.start_at, endAt: receipt.end_at,
    expectedAdUpdatedAt: creative.updatedAt, expectedTargetingUpdatedAt: creative.targetingUpdatedAt }
  assert.equal((await review(proposed, 'verify-ad'))?.advertisingMaximum, 20)
  assert.deepEqual(submitted, { name: 'adgoes_ad_get', arguments: { projectId, campaignId, adId } })
  assert.equal((await set.dispatch('adgoes_deploy_paused_ad', { ...proposed, expectedReservationAmount: 99 },
    'wrong-reservation', undefined, true)).success, false)
  assert.deepEqual(submitted, { name: 'adgoes_platform_accounts_list', arguments: { projectId } })
  assert.deepEqual(signedReservations, [])
  await set.dispatch('adgoes_deploy_paused_ad', { ...proposed, expectedReservationAmount: 20 },
    'signed-reservation', undefined, true)
  assert.deepEqual(signedReservations, [20])
  account.currency = 'USD'
  assert.equal(await review(proposed, 'changed-account'), null)
  account.currency = 'EUR'
  policy.adgoes_ad_get = false
  assert.equal(await review(proposed, 'revoked-ad'), null)
  const file = { projectId, name: asset.name, mimeType: asset.mimeType, size: asset.size, sha256: asset.sha256 }
  const upload = set.entries.find(entry => entry.exposedName === 'adgoes_asset_upload_begin')!.readAdvertisingReview!
  assert.equal(await upload(file, 'revoked-client'), null)
  delete policy.adgoes_project_get
  const refreshed = await advertisingToolset(deps, context, payload, network)
  const clientReview = refreshed.entries.find(entry => entry.exposedName === 'adgoes_asset_upload_begin')!.readAdvertisingReview!
  assert.deepEqual(await clientReview(file, 'verify-client'), { advertisingHandoffProjectId: projectId, advertisingHandoffOwner: user })
  assert.equal(await clientReview({ ...file, projectId: randomUUID() }, 'wrong-client'), null)
  assert.equal(savedHandoff, undefined)
  assert.equal((await refreshed.dispatch('adgoes_asset_upload_begin', file, 'unbound', undefined, true)).success, false)
  payload.actorContext.approval = { approvalId: randomUUID(), approvalProof: 'test-proof' }
  authorizedRow.advertisingHandoffProjectId = projectId
  const handoff = await refreshed.dispatch('adgoes_asset_upload_begin', file, 'upload', undefined, true)
  assert.deepEqual(JSON.parse(handoff.output), { pendingHumanUpload: true })
  assert.match(JSON.stringify(savedHandoff), /"advertisingUploadReady":true/)
  const accountArgs = { projectId, accountId: 'acct', platform: 'meta' }
  const connection = await refreshed.dispatch('adgoes_platform_account_connect', accountArgs, 'connect', undefined, true)
  assert.deepEqual(JSON.parse(connection.output), { awaitingProviderAuthorization: true })
  assert.ok(JSON.stringify(savedHandoff).includes(authorize))
  savedHandoff = undefined
  uploadResponse = { ...uploadResponse, headers: { Authorization: 'Bearer private' } }
  const rejectedHandoff = await refreshed.dispatch('adgoes_asset_upload_begin', file, 'private-upload', undefined, true)
  assert.equal(rejectedHandoff.success, false)
  assert.equal(savedHandoff, undefined)
  assert.doesNotMatch(rejectedHandoff.output, /Bearer|https:/)
  const attach = refreshed.entries.find(entry => entry.exposedName === 'adgoes_creative_update')!.readAdvertisingReview!
  assert.deepEqual(await attach({ projectId, creativeAssetId: assetId }, 'attach'), { advertisingAsset: asset })
  policy.adgoes_asset_get = false
  assert.equal(await attach({ projectId, creativeAssetId: assetId }, 'revoked-asset'), null)
  const callsBefore = methods.filter(method => method === 'tools/call').length
  const name = 'adgoes_platform_accounts_list'
  assert.equal((await set.dispatch(name, {}, 'missing-client'))?.success, false)
  const args = { projectId: randomUUID() }
  assert.equal((await set.dispatch(name, args, 'read'))?.success, true)
  policy[name] = false
  assert.equal((await set.dispatch(name, args, 'revoked-policy'))?.success, false)
  delete policy[name]
  revokeAfterInitialized = true
  assert.equal((await set.dispatch(name, args, 'revoked-after-handshake')).success, false)
  revokeAfterInitialized = false
  delete policy[name]
  admitted = false
  assert.equal((await set.dispatch(name, args, 'revoked-membership'))?.success, false)
  assert.equal(methods.filter(method => method === 'tools/call').length, callsBefore + 1)
  context.channel.owningTeamId = randomUUID()
  assert.deepEqual((await advertisingToolset(deps, context, payload, network)).entries.map(row => row.exposedName), ['advertising_access_status'])
})
