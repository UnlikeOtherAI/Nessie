import { randomUUID } from 'node:crypto'

import { Pool } from 'pg'

import { assertAuthControlAdmission, type AdmittedAuthControl } from './auth-control-admission.js'
import { signPinnedTransactionFrame } from './transaction-scope-proof.js'
import { withoutAdmittedTeamScope } from './team-data-scope.js'

const authMethods = ['inspectSession', 'inspectCredential', 'resolveJobAuthority', 'bindVerifiedTeam', 'resolveSelectableTeams',
  'issueScopedSession', 'rotateRefreshFamily', 'beginTeamSwitch', 'consumeTeamSwitch', 'revokeOwnSession', 'revokeOwnFamily',
  'listOwnSessions', 'bootstrapLocalInstall', 'inspectLocalLogin', 'commitLocalLogin', 'changeLocalPassword',
  'beginVoiceRotation', 'inspectVoiceRotation', 'registerVoiceInstallation', 'readOwnVoiceInstallation',
  'revokeOwnVoiceInstallation',
  'getDirectoryBinding', 'readCurrentTeamProductMetadata', 'resolveDirectorySubjects',
  'getLocalDirectoryProfile', 'setLocalDirectoryProfile',
  'setSuperAdmin', 'getSuperAdmin', 'beginPurposeCapability', 'consumePurposeCapability', 'retireExpiredAuthState',
  'createLocalDirectoryAsset', 'readLocalDirectoryAsset', 'deleteLocalDirectoryAsset', 'captureSourceAuthority',
  'publishMcpApiKeySecret', 'publishMcpTeamClientSecret',
  'publishHubspotSecret', 'countRequestRateLimit', 'readRequestRateLimitWindows',
  'beginLearningCallback', 'inspectLearningCallback', 'confirmLearningCallback', 'admitOriginalBrowserTeardown'] as const
const policyMethods = ['getEffectiveOrgPolicy', 'getOrgAccessPolicy', 'setOrgAccessPolicy', 'setOrgBuiltinToolRestriction',
  'ensureOrganizationDefaults', 'setOrgPublicCatalogRestriction',
  'setOrgPolicyRoleBindings', 'setOrgPolicySubjectRestrictions', 'getApprovedRatePolicy', 'setOrgApprovedRates',
  'getOrgDomainPolicy', 'setOrgDomainPolicy', 'getEffectiveInferencePolicy', 'setOrgInferencePolicy',
  'evaluateOrgRunAdmission', 'evaluateOrgRunContinuation', 'evaluateOrgStorageAdmission'] as const
const descriptorMethods = ['listPublicToolDescriptors', 'listPublicCatalogDescriptors', 'getPublicDescriptor',
  'installPublicConnectorDescriptors',
  'claimPublicRegistrySync', 'finishPublicRegistrySync', 'readPublicRegistrySyncStatus', 'setOrgPublicCatalogRestriction',
  'resolveIssuerClient', 'getInstanceBrand', 'setInstanceBrand', 'getPublicNews', 'publishPublicNews',
  'readTransportConfiguration', 'writeTransportConfiguration', 'readCapacityConfiguration',
  'writeCapacityConfiguration'] as const
const dispatchMethods = ['registerWorkerBoot', 'heartbeatWorkerBoot', 'revokeWorkerBoot', 'claimNextJob', 'resolveCurrentClaim',
  'admitCurrentClaim', 'renewClaim', 'settleClaim', 'claimControlTick', 'validateControlTick', 'renewControlTick',
  'settleControlTick', 'claimSweepPage',
  'resolveCurrentSweepClaim', 'admitCurrentSweepClaim', 'renewSweepClaim', 'settleSweepClaim',
  'claimReplayExpiryBatch', 'deleteClaimedExpiredEvent', 'registerOwnRunner', 'heartbeatOwnRunner',
  'listCapacityForAdmittedExecution', 'expireStaleRunner', 'reduceApprovalExpiry', 'reduceAgentCardExpiry',
  'reducePushPresenceExpiry', 'reduceLocalInferenceExpiry', 'reduceWorkflowStepExpiry', 'reduceCommsReplyExpiry',
  'reduceImportStagingExpiry', 'pruneOriginalLearningCallback', 'readVaultTombstoneErasure', 'completeVaultTombstoneErasure',
  'prepareOriginalBrowserTeardown', 'confirmOriginalBrowserTeardownAdmission', 'reduceOriginalBrowserTeardown',
  'assertOriginalBrowserTeardown', 'completeOriginalBrowserTeardown'] as const
type Input = Record<string, unknown>
type ControlOperation = (cap: AdmittedAuthControl, input: Input) => Promise<unknown>
type Handle<Names extends string> = Readonly<Record<Names, ControlOperation>>
type Class = 'auth' | 'policy' | 'descriptor' | 'dispatch'
const pools = new Map<Class, Pool>()
const startups = new Map<Class, Promise<void>>()

const privatePool = (role: Class): Pool => {
  const existing = pools.get(role)
  if (existing) return existing
  const url = process.env[`${role.toUpperCase()}_CONTROL_DATABASE_URL`]
  if (!url) throw new Error('The dedicated control connection is not configured.')
  const pool = new Pool({ connectionString: url, max: 2, idleTimeoutMillis: 30_000 })
  pool.on('error', () => { /* Never expose control connection or credential details. */ })
  pools.set(role, pool)
  return pool
}

const execute = async (role: Class, operation: string, cap: AdmittedAuthControl, input: Input): Promise<unknown> => {
  assertAuthControlAdmission(cap)
  if (!input || typeof input !== 'object' || Array.isArray(input) || '_controlAssertion' in input) {
    throw new Error('A closed control input is required.')
  }
  const serialized = JSON.stringify(input)
  if (!serialized || Buffer.byteLength(serialized) > 131_072) throw new Error('Control input exceeds its bound.')
  const pool = privatePool(role)
  let startup = startups.get(role)
  if (!startup) {
    startup = pool.query('SELECT security.check_closed_catalogue($1) AS safe', [`nessie_${role}_control`]).then((result) => {
      if (result.rows[0]?.safe !== true) throw new Error('The control connection has unsafe privileges.')
    })
    startups.set(role, startup)
  }
  await startup
  return withoutAdmittedTeamScope(async () => {
    const client = await pool.connect()
    let discard = false
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED')
      await client.query("SELECT set_config('statement_timeout','5000',true),set_config('idle_in_transaction_session_timeout','10000',true)")
      const digest = (await client.query("SELECT encode(public.digest($1::jsonb::text,'sha256'),'hex') AS digest", [serialized])).rows[0]?.digest
      if (typeof digest !== 'string') throw new Error('The control input digest is unavailable.')
      const assertion = await signPinnedTransactionFrame(async (sql, values) =>
        (await client.query(sql, values ? [...values] : undefined)).rows, (facts, keyId, audience) => {
        assertAuthControlAdmission(cap)
        const now = Date.now()
        return ['1', `nessie.${role}-control.transaction.v1`, audience, facts.database, facts.database_oid,
          facts.backend_pid, facts.full_xid, operation, digest, cap.kind, cap.principalId ?? '', cap.subjectVersion ?? '',
          cap.organizationId ?? '', cap.teamId ?? '', cap.authorityRef ?? '', cap.authorityFence ?? '',
          cap.externalOrganizationId ?? '', cap.externalTeamId ?? '', cap.uoaSubject ?? '', cap.uoaTokenVersion ?? '',
          cap.uoaOrganizationRole ?? '', cap.issuerId, cap.evidenceDigest, String(now),
          String(Math.min(cap.expiresAt, now + 30_000)), randomUUID(), keyId]
      })
      const closed = { ...JSON.parse(serialized) as Input, _controlAssertion: assertion }
      const result = await client.query(`SELECT security.${operation}($1::jsonb) AS value`, [JSON.stringify(closed)])
      assertAuthControlAdmission(cap)
      await client.query('COMMIT')
      return result.rows[0]?.value
    } catch (error) {
      try { await client.query('ROLLBACK') } catch { discard = true }
      const refusal = new Error('The fixed control operation was refused.') as Error & { code?: string }
      if (error && typeof error === 'object' && 'code' in error) refusal.code = String(error.code)
      throw refusal
    } finally { client.release(discard) }
  })
}

const handle = <Names extends string>(role: Class, names: readonly Names[]): Handle<Names> => Object.freeze(
  Object.fromEntries(names.map((name) => {
    // Names are compiled constants; callers cannot choose the SQL function or signing domain.
    const operation = `${role}_${name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`)}`
    return [name, (cap: AdmittedAuthControl, input: Input) => execute(role, operation, cap, input)]
  })),
) as Handle<Names>

export const getAuthControl = (): Handle<typeof authMethods[number]> => handle('auth', authMethods)
export const getOrgPolicy = (): Handle<typeof policyMethods[number]> => handle('policy', policyMethods)
export const getDescriptors = (): Handle<typeof descriptorMethods[number]> => handle('descriptor', descriptorMethods)
export const getDispatchControl = (): Handle<typeof dispatchMethods[number]> => handle('dispatch', dispatchMethods)

export const disconnectControlPools = async (): Promise<void> => {
  const existing = [...pools.values()]
  pools.clear(); startups.clear()
  await Promise.all(existing.map((pool) => pool.end()))
}
