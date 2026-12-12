// Nessie grants known AdGoes operations per hired agent. Discovery determines live availability.
const sharedReads = ['workspace_get', 'projects_list', 'provider_capabilities', 'draft_geography']
const workspaceReads = ['team_alerts_list', 'team_audit_decisions_list', 'team_audit_decision_get']
const clientReads = ['project_get', 'campaigns_list', 'campaign_get', 'settings_get', 'budget_history',
  'ads_list', 'ad_get', 'targeting_get', 'launch_readiness', 'report_performance',
  'platform_accounts_list', 'deployment_get', 'ad_performance', 'budget_ledger', 'budget_export',
  'audit_decisions_list', 'audit_decision_get', 'alerts_list', 'replacement_targeting_get',
  'provider_options', 'deployment_market_check', 'deployment_budget_terms', 'assets_list', 'asset_get']
const clientWrites = ['project_update', 'campaign_create', 'campaign_update', 'campaign_details_update', 'campaign_copy_update',
  'settings_update', 'ad_create', 'creative_update', 'targeting_set', 'targeting_approve', 'ad_review',
  'platform_account_connect', 'platform_account_disconnect', 'deploy_paused_ad', 'deployment_refresh',
  'deployment_set_status', 'deployment_update_budget', 'alert_acknowledge', 'replacement_create',
  'replacement_targeting_set', 'replacement_targeting_approve', 'asset_upload_begin']

export type AdvertisingOperation = { name: string; scope: 'both' | 'workspace' | 'project'; write: boolean }

const operations = (names: string[], scope: AdvertisingOperation['scope'], write: boolean) =>
  names.map(name => ({ name: 'adgoes_' + name, scope, write }))

export const ADVERTISING_OPERATIONS: readonly AdvertisingOperation[] = [
  ...operations(sharedReads, 'both', false), ...operations(clientReads, 'project', false),
  ...operations(workspaceReads, 'workspace', false),
  ...operations(['project_create', 'team_alert_acknowledge'], 'workspace', true), ...operations(clientWrites, 'project', true),
]

export const advertisingOperation = (name: string) => ADVERTISING_OPERATIONS.find(op => op.name === name)

export const advertisingBudgetSource = {
  amazon: 'https://advertising.amazon.com/resources/whats-new/sponsored-ads-daily-budgeting-policy-and-options',
  microsoft: 'https://learn.microsoft.com/en-us/advertising/guides/budget-bid-strategies?view=bingads-13',
} as const

export function advertisingPolicySource(platform: unknown, policyId: unknown, sourceUrl: unknown) {
  if (platform !== 'amazon' && platform !== 'microsoft') return null
  const expected = platform === 'amazon' ? 'AMAZON_SP_DAILY_V1' : 'MICROSOFT_SEARCH_DAILY_STANDARD_V1'
  const official = advertisingBudgetSource[platform]
  return policyId === expected && sourceUrl === official ? official : null
}

export const advertisingOperationAllowed = (name: string, policy: unknown): boolean =>
  Boolean(advertisingOperation(name)) && (policy == null ||
    (typeof policy === 'object' && !Array.isArray(policy) && (Reflect.get(policy, name) ?? true) === true))
