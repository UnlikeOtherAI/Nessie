import { recordAdvertisingHandoff } from './advertising-upload.js'
import { McpAuthError, McpClientManager, type McpToolDescriptor } from '@nessie/mcp-client'
import { loadUoaDelegatedIdentitySettings, resolveDeepCrmPerson, resolveLiveEntitlementDecision,
  type UoaDelegatedIdentitySettings, type UoaOrgRequestDeps, type safeFetch } from '@nessie/runtime'
import { advertisingOperation, advertisingOperationAllowed, isUoaGuestRole, matchesActorAuthorityReference,
  type RunExecuteJobPayload } from '@nessie/schemas'
import { normalizeAdvertisingArguments } from './advertising-arguments.js'
import { campaignContentEdit, campaignReviewAgain, campaignRevisionEdit, reviewedCampaign } from './advertising-campaign.js'
import { containsPrivateAssetTransfer, isAdvertisingAssetTool, publicAdvertisingAssetResult, publicAdvertisingCreative } from './advertising-assets.js'
import { verifiedDeploymentObservation } from './advertising-observation.js'
import { advertisingDeploymentReservation, reviewedAdvertisingAccount } from './advertising-schedule.js'
import { confirmedAdvertisingEdit, selectedTeamAlert } from './advertising-outcome.js'
import { advertisingBudgetReviewAgain, budgetTermsConflict, needsAverageBudgetTerms, verifiedAverageBudgetTerms } from './advertising-budget.js'
import { advertisingCreativeReview, advertisingDeliveryDates,
  advertisingTargetingReview, needsAdvertisingCreative } from './advertising-review.js'
import { advertisingReceipt, advertisingResult, advertisingReceiptMatches, advertisingDeploymentWrite, completeDeploymentReceipt } from './advertising-receipt.js'
import { ADGOES_MCP, advertisingFetch } from './advertising-transport.js'
import type { RunContext, ExecutionDependencies } from './execute/types.js'
import { blocksPrivateMcpDestination } from './mcp-private-destination.js'
import type { McpToolEntry, McpToolset } from './mcp-toolset.js'

export const advertisingWrite = (descriptor: McpToolDescriptor) =>
  descriptor.annotations?.readOnlyHint !== true || advertisingOperation(descriptor.name)?.write !== false

const failure = (output: string) => ({ success: false, output, inputSummary: 'AdGoes.live' })

/** Available only to the selected team's hired specialist, on a turn with captured human authority. */
export async function advertisingToolset(deps: ExecutionDependencies, context: RunContext,
  payload: RunExecuteJobPayload, network: {
    settings?: UoaDelegatedIdentitySettings; send?: typeof safeFetch
    membership?: Pick<UoaOrgRequestDeps, 'fetchImpl' | 'resolveHost'>
  } = {}): Promise<McpToolset> {
  const actor = context.originalHumanActor
  const teamId = context.channel.owningTeamId
  const userId = actor?.actor.actorType === 'user' ? actor.actor.actorId : undefined
  const settings = network.settings ?? loadUoaDelegatedIdentitySettings()
  const canAct = actor && userId && teamId && !actor.actionContext.agentCredentialId
    && actor.tenant.teamId === teamId && actor.tenant.organizationId === context.channel.organizationId
    && context.agent.teamId === teamId
    && !actor.actionContext.machinePurpose && Boolean(actor.actionContext.uoaIdentity?.assuranceCredentialId)
    && matchesActorAuthorityReference(actor, payload.actorContext)
  const descriptors = new Map<string, McpToolDescriptor>()
  let unavailable = 'Open the Advertising Agent in the selected work team with your UnlikeOtherAI sign-in.'
  const admit = async (toolName?: string) => {
    if (!canAct || !settings) return null
    if (!context.assertHumanAuthority) return null
    await context.assertHumanAuthority()
    if (!matchesActorAuthorityReference(actor, payload.actorContext)) return null
    const team = await deps.prisma.team.findFirst({
      where: { id: teamId, project: { organizationId: actor.tenant.organizationId } },
      select: { externalOrgId: true, externalTeamId: true } })
    if (!team?.externalOrgId || !team.externalTeamId) return null
    const resolved = resolveDeepCrmPerson(actor, {
      externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId })
    if (!('person' in resolved)) return null
    const access = await resolveLiveEntitlementDecision(deps.prisma, { organizationId: actor.tenant.organizationId,
      userId, uoaIdentity: actor.actionContext.uoaIdentity },
    { ...network.membership, settings, assuranceResolver: deps.uoaAssuranceResolver })
    if (access.status !== 'allowed' || access.entitlements.kind !== 'uoa'
      || !access.entitlements.teamIds.includes(teamId)
      // Campaigns are the whole team's, so a guest of it has none.
      || isUoaGuestRole(access.entitlements.teamRoles[team.externalTeamId])) return null
    const agent = await deps.prisma.agent.findFirst({ where: { id: context.agent.id,
      teamId, organizationId: actor.tenant.organizationId, recruitKey: 'advertising-agent', deletedAt: null },
      select: { toolPolicy: true } })
    if (!agent || toolName && !advertisingOperationAllowed(toolName, agent.toolPolicy)) return null
    return { identity: resolved.person.identity, policy: agent.toolPolicy }
  }
  const connect = async (manager: McpClientManager, toolCallId: string,
    call?: { tool: string; args: Record<string, unknown>; approved: boolean }, onConflict?: () => void) => {
    const access = await admit(call?.tool)
    if (!access || !settings) throw new Error('Advertising access is unavailable.')
    const id = await manager.open({ transport: 'http', url: ADGOES_MCP, fetchImpl: advertisingFetch({
      assertCallAllowed: async name => {
        if (!await admit(name)) throw new Error('Advertising access changed before submission.')
      },
      identity: access.identity, send: network.send, onConflict,
      settings: { ...settings, assuranceResolver: deps.uoaAssuranceResolver },
      provenance: { agentId: context.agent.id, runId: context.run.id, toolCallId,
        requestId: payload.actorContext.actionContext.requestId }, call,
    }) })
    return { id, policy: access.policy }
  }

  if (canAct && settings) {
    const manager = new McpClientManager()
    try {
      const { id, policy } = await connect(manager, 'discovery')
      const inventory = await manager.discoverCompleteMetadata(id, { timeoutMs: 15000 })
      if (!inventory.complete) throw new Error('Incomplete advertising tool inventory.')
      for (const tool of inventory.tools) {
        if (advertisingOperationAllowed(tool.name, policy)) descriptors.set(tool.name, tool)
      }
      unavailable = 'AdGoes.live offered no advertising operations for this person and team.'
    } catch (error) {
      unavailable = error instanceof McpAuthError ? 'AdGoes.live refused access for the selected team.'
        : 'Advertising access or discovery is unavailable. Check the selected team and the AdGoes.live service.'
    } finally { await manager.closeAll() }
  }
  const dispatch: McpToolset['dispatch'] = async (name, args, toolCallId, signal, approved) => {
    const tool = descriptors.get(name)
    if (!tool || !toolCallId) return failure(unavailable)
    const write = advertisingWrite(tool)
    if (write && !approved) return failure('This change needs the original person to approve its exact arguments.')
    const scope = advertisingOperation(name)?.scope
    if (scope === 'workspace' && ['projectId', 'project_id', 'teamId', 'team_id', 'organizationId', 'organization_id']
      .some(key => Object.hasOwn(args, key))) return failure('This operation uses the original requester’s selected team.')
    if (scope === 'project' && (typeof args.projectId !== 'string' || !args.projectId)) {
      return failure('Select the AdGoes.live client by its project ID.')
    }
    if (blocksPrivateMcpDestination({ agentKind: 'shared', consumedSources: context.consumedSources, ownerUserId: userId })) {
      return failure('This conversation contains private material from another person.')
    }
    const manager = new McpClientManager()
    let conflict: string | undefined
    try {
      signal?.throwIfAborted()
      const frozen = normalizeAdvertisingArguments(args, name)
      let priorCampaign: Record<string, unknown> | undefined
      if (campaignContentEdit(name) || name === 'adgoes_campaign_update' &&
          (frozen.budget !== undefined || frozen.estimation_snapshot !== undefined)) {
        const { projectId, campaignId } = frozen
        const prior = await dispatch('adgoes_campaign_get', { projectId, campaignId }, toolCallId + '/before', signal)
        const row = prior.success && reviewedCampaign(frozen, advertisingReceipt(prior.output), name)
        if (!row || frozen.estimation_snapshot !== undefined && !Object.hasOwn(row, 'latest_estimation_snapshot')) {
          return failure(campaignReviewAgain)
        }
        priorCampaign = row
      }
      if (name === 'adgoes_deploy_paused_ad') {
        const account = await reviewedAccount(frozen, toolCallId)
        const reservation = advertisingDeploymentReservation(frozen, account?.scheduleTimeZone ?? account?.timeZone)
        if (!reservation || frozen.expectedReservationAmount !== reservation.amount) {
          return failure('Confirm the current account-local reservation before deploying.')
        }
      }
      const { id } = await connect(manager, toolCallId,
        { tool: name, args: frozen, approved: write && approved === true },
        () => {
          if (needsAverageBudgetTerms(name, frozen)) conflict = advertisingBudgetReviewAgain
          if (campaignRevisionEdit(name)) conflict = campaignReviewAgain
        })
      const startedAt = Date.now()
      const result = await manager.callTool(id, name, frozen, { abort: signal, timeoutMs: 20000 })
      if (conflict) return failure(conflict)
      if (result.isError && needsAverageBudgetTerms(name, frozen) &&
          budgetTermsConflict(result.content)) {
        return failure(advertisingBudgetReviewAgain)
      }
      context.consumedSources?.add({ scopeType: 'user', scopeId: userId! })
      let output = JSON.stringify(result.structuredContent ?? result.content)
      if (name === 'adgoes_platform_account_connect') {
        const envelope = advertisingReceipt(output)
        const resultUrl = !result.isError && result.resultType !== 'input_required' &&
          envelope && Object.keys(envelope).length === 1 && envelope.authorizationUrl
        if (typeof resultUrl !== 'string') return failure('AdGoes.live did not confirm the authorization request.')
        const url = new URL(resultUrl)
        if (url.protocol !== 'https:' || url.username || url.password ||
            !await recordAdvertisingHandoff(deps, context, payload, frozen, resultUrl)) {
          return failure('The provider authorization link could not be delivered to the original requester.')
        }
        return { success: true, inputSummary: name, output: JSON.stringify({ awaitingProviderAuthorization: true }) }
      }
      if (isAdvertisingAssetTool(name)) {
        const safe = !result.isError && result.resultType !== 'input_required'
          ? publicAdvertisingAssetResult(name, frozen, advertisingResult(output)) : null
        if (safe && name === 'adgoes_asset_upload_begin') {
          const ready = await recordAdvertisingHandoff(deps, context, payload, frozen)
          if (!ready) return failure('The verified upload handoff could not be saved to the original approval.')
        }
        return safe && !containsPrivateAssetTransfer(JSON.stringify(safe))
          ? { success: true, output: JSON.stringify(safe), inputSummary: name }
          : failure('AdGoes.live did not confirm the asset request.')
      }
      if (result.resultType === 'input_required') return failure('AdGoes.live still needs input. Completion is unconfirmed.')
      if (!result.isError && ['adgoes_ad_get', 'adgoes_ads_list', 'adgoes_ad_create', 'adgoes_creative_update'].includes(name)) {
        const raw = advertisingResult(output)
        const safe = name !== 'adgoes_ads_list' ? publicAdvertisingCreative(raw)
          : Array.isArray(raw) ? raw.map(publicAdvertisingCreative) : null
        if (!safe || Array.isArray(safe) && safe.some(item => !item)) return failure('The saved creative is unavailable.')
        const publicOutput = JSON.stringify(safe)
        output = publicOutput
      }
      if (containsPrivateAssetTransfer(output)) return failure('AdGoes.live returned private asset delivery data.')
      if (write && !result.isError && !result.structuredContent && !result.content.length) {
        return failure('AdGoes.live returned no receipt. Read back its state before retrying.')
      }
      if (write && !result.isError) {
        const read = async (toolName: string, input: Record<string, unknown>) => {
          const state = await dispatch(toolName, input, toolCallId + '/readback', signal)
          return state.success ? advertisingResult(state.output) : null
        }
        const receipt = advertisingReceipt(output)
        if (advertisingDeploymentWrite(name)) {
          if (receipt && completeDeploymentReceipt(name, frozen, receipt)) {
            const observation = await verifiedDeploymentObservation(name, frozen, receipt, startedAt, read)
            if (observation) {
              return { success: observation.complete, output: JSON.stringify(observation), inputSummary: name }
            }
          }
          return failure('Deployment outcome is unresolved. Read the receipt before retrying. Receipt: ' + output)
        }
        if (!receipt || !await confirmedAdvertisingEdit(name, frozen, receipt, read, priorCampaign)) {
          return failure('AdGoes.live did not confirm the change on readback. Receipt: ' + output)
        }
      }
      return { success: !result.isError, output, inputSummary: name }
    } catch (error) {
      if (conflict) return failure(conflict)
      if (error instanceof McpAuthError) return failure('AdGoes.live refused access. Check your current team.')
      return failure(write ? 'AdGoes.live did not confirm the change. Read back its state before retrying.'
        : 'Advertising access or the requested operation is unavailable.')
    } finally { await manager.closeAll() }
  }
  const reviewedAccount = async (args: Record<string, unknown>, toolCallId: string) => {
    const accounts = await dispatch('adgoes_platform_accounts_list', { projectId: args.projectId }, toolCallId + '/account')
    const rows = accounts.success && advertisingResult(accounts.output)
    return reviewedAdvertisingAccount(rows, args)
  }
  const entry = (tool: McpToolDescriptor): McpToolEntry => ({
    exposedName: tool.name, originalToolName: tool.name, registryEntryId: tool.name, instanceId: 'adgoes',
    connectorLabel: 'AdGoes.live', scopeType: userId ? 'user' : 'organization', scopeId: userId ?? context.channel.organizationId,
    personalCredentialOwnerUserId: userId ?? null,
    title: tool.title ?? tool.name, description: tool.description ?? tool.name, inputSchema: tool.inputSchema,
    ...(campaignRevisionEdit(tool.name) || needsAdvertisingCreative(tool.name) || ['adgoes_ad_create', 'adgoes_creative_update', 'adgoes_asset_upload_begin',
      'adgoes_targeting_approve', 'adgoes_replacement_targeting_approve', 'adgoes_platform_account_connect',
      'adgoes_team_alert_acknowledge',
      'adgoes_deployment_set_status', 'adgoes_deployment_update_budget'].includes(tool.name) ? {
      readAdvertisingReview: async (args: Record<string, unknown>, toolCallId: string) => {
        const { projectId, campaignId, adId } = args
        if (campaignRevisionEdit(tool.name)) {
          const current = await dispatch('adgoes_campaign_get', { projectId, campaignId }, toolCallId + '/campaign')
          const campaign = current.success && reviewedCampaign(args, advertisingReceipt(current.output), tool.name)
          if (campaign && tool.name === 'adgoes_campaign_details_update' && args.imageAssetId != null) {
            const asset = await dispatch('adgoes_asset_get', { projectId, assetId: args.imageAssetId }, toolCallId + '/asset')
            const image = asset.success && advertisingReceipt(asset.output)
            if (!image || image.id !== args.imageAssetId || image.kind !== 'image') return null
            return { advertisingCampaignRevision: campaign.updated_at, advertisingAsset: image }
          }
          return campaign ? { advertisingCampaignRevision: campaign.updated_at } : null
        }
        if (tool.name === 'adgoes_team_alert_acknowledge') {
          const result = await dispatch('adgoes_team_alerts_list', { alertId: args.alertId, is_resolved: 'false' },
            toolCallId + '/alert')
          const alert = result.success && selectedTeamAlert(advertisingResult(result.output), args.alertId, false)
          if (!alert || typeof alert.title !== 'string' || !alert.title.trim()) return null
          return { advertisingAlert: alert.title, advertisingClient: alert.project_id ?? null,
            advertisingCampaign: alert.campaign_id ?? null }
        }
        if (tool.name === 'adgoes_deployment_set_status' || tool.name === 'adgoes_deployment_update_budget') {
          const account = await reviewedAccount(args, toolCallId)
          if (!account) return null
          const outcome = await dispatch('adgoes_deployment_budget_terms', { projectId, campaignId, adId,
            platform: args.platform, accountId: args.accountId,
            ...(tool.name === 'adgoes_deployment_update_budget' ? { dailyBudget: args.dailyBudget } : {}),
          }, toolCallId + '/terms')
          const verified = outcome.success &&
            verifiedAverageBudgetTerms(tool.name, args, advertisingReceipt(outcome.output)?.terms)
          return verified
            ? { advertisingBudgetTerms: verified, advertisingReservation: verified.localReservationAmount,
              ...advertisingDeliveryDates(args, account.scheduleTimeZone) } : null
        }
        if (tool.name === 'adgoes_targeting_approve' || tool.name === 'adgoes_replacement_targeting_approve') {
          const replacement = tool.name === 'adgoes_replacement_targeting_approve'
          const criteria = await dispatch(replacement ? 'adgoes_replacement_targeting_get' : 'adgoes_targeting_get',
            { projectId, campaignId, ...(replacement ? { adId } : {}) }, toolCallId + '/targeting')
          return criteria.success
            ? advertisingTargetingReview(tool.name, args, advertisingReceipt(criteria.output)) : null
        }
        if (tool.name === 'adgoes_asset_upload_begin' || tool.name === 'adgoes_platform_account_connect') {
          const client = await dispatch('adgoes_project_get', { projectId }, toolCallId + '/client')
          return client.success && advertisingReceipt(client.output)?.id === projectId
            ? { advertisingHandoffProjectId: projectId, advertisingHandoffOwner: userId } : null
        }
        if (tool.name === 'adgoes_ad_create' || tool.name === 'adgoes_creative_update') {
          const asset = await dispatch('adgoes_asset_get', { projectId, assetId: args.creativeAssetId }, toolCallId + '/asset')
          const metadata = asset.success && advertisingReceipt(asset.output)
          return metadata ? { advertisingAsset: metadata } : null
        }
        const deploy = tool.name === 'adgoes_deploy_paused_ad'
        const account = deploy ? await reviewedAccount(args, toolCallId) : null
        if (deploy && !account) return null
        const detail = await dispatch('adgoes_ad_get', { projectId, campaignId, adId }, toolCallId + '/creative')
        return detail.success ? advertisingCreativeReview(tool.name, args, advertisingReceipt(detail.output),
          account?.scheduleTimeZone ?? account?.timeZone) : null
      },
    } : {}),
    ...(['adgoes_deployment_set_status', 'adgoes_deployment_update_budget'].includes(tool.name) ? {
      verifyAdvertisingReceipt: async (args: Record<string, unknown>, toolCallId: string) => {
        const { projectId, campaignId, adId } = args
        if (!await reviewedAccount(args, toolCallId)) return false
        const receipt = await dispatch('adgoes_deployment_get', { projectId, campaignId, adId }, toolCallId + '/receipt')
        return receipt.success && advertisingReceiptMatches(tool.name, args, advertisingReceipt(receipt.output))
      },
    } : {}),
    ...(advertisingWrite(tool) && userId ? { advertisingApproverId: userId } : {}),
  })
  const entries = [...descriptors.values()].map(entry)
  if (!entries.length) entries.push({ ...entry({ name: 'advertising_access_status',
    description: 'Explain why the advertising tools are unavailable.', inputSchema: { type: 'object', properties: {} } }),
    advertisingApproverId: undefined })
  return { entries, dispatch, managedResearchToolNames: new Set(), timeoutErrorFor: () => null }
}
