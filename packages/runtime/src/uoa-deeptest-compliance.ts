import {
  createUoaSubjectAssertion,
  loadUoaDelegatedIdentitySettings,
  type UoaDelegatedIdentitySettings,
  type UoaSubjectAssertionIdentity,
} from './uoa-delegated-identity.js'
import { requestUoaOrganization, type UoaOrgRequestDeps } from './uoa-org-request.js'

export type UoaKycState = 'none' | 'checking' | 'verified' | 'refused'
export type UoaKycRefusalReason = 'cancelled' | 'expired' | 'mismatch' | 'unreadable'

export type UoaSelfKycStatus = {
  user_id: string
  state: UoaKycState
  verified_at: string | null
  verified_name: string | null
  refusal_reason: UoaKycRefusalReason | null
}

export type UoaMemberKycStatus = {
  state: UoaKycState
  verified_at: string | null
}

export type UoaKycStatusResponse = {
  self: UoaSelfKycStatus
  members: Record<string, UoaMemberKycStatus>
}

export type UoaOrgContractDocument = {
  version: string
  revised_at: string
  draft: boolean
  sha256: string
  sections: ReadonlyArray<{ id: string; title: string; paragraphs: readonly string[] }>
}

export type UoaOrgContractAgreement =
  | { state: 'unsigned' }
  | { state: 'asked'; asked_at: string; asked_user_id: string; asked_name: string }
  | {
      state: 'signed'
      signed_at: string
      signed_by_user_id: string
      signed_by_name: string
      signer_role: string
      version: string
      verification_reference: string
    }

export type UoaOrgContractStatusResponse = {
  organisation_id: string
  organisation_name: string
  contract_key: string
  document: UoaOrgContractDocument
  agreement: UoaOrgContractAgreement
  viewer_kyc: UoaSelfKycStatus
}

export const DEEPTEST_CONTRACT_KEY = 'deeptest_authorization'

const assertionFor = async (
  settings: UoaDelegatedIdentitySettings,
  identity: UoaSubjectAssertionIdentity,
  path: string,
): Promise<string> =>
  createUoaSubjectAssertion(
    settings,
    identity,
    `${settings.authBaseUrl.replace(/\/$/, '')}${path}`,
  )

export type UoaDeepTestComplianceClient = {
  getKycStatus: (
    identity: UoaSubjectAssertionIdentity,
    options?: { orgId?: string; userIds?: string[] },
  ) => Promise<UoaKycStatusResponse>
  createKycSession: (
    identity: UoaSubjectAssertionIdentity,
    returnUrl: string,
  ) => Promise<{ session_id: string; url: string; status: UoaKycState }>
  refreshKycStatus: (identity: UoaSubjectAssertionIdentity) => Promise<{ self: UoaSelfKycStatus }>
  getOrgContract: (
    identity: UoaSubjectAssertionIdentity,
    orgId: string,
  ) => Promise<UoaOrgContractStatusResponse>
  signOrgContract: (
    identity: UoaSubjectAssertionIdentity,
    orgId: string,
    input: { signerRole: string; contractVersion: string },
  ) => Promise<UoaOrgContractStatusResponse>
  askOrgContractSigner: (
    identity: UoaSubjectAssertionIdentity,
    orgId: string,
    targetUserId: string,
  ) => Promise<UoaOrgContractStatusResponse>
}

export const createUoaDeepTestComplianceClient = (
  settings: UoaDelegatedIdentitySettings,
  deps: UoaOrgRequestDeps = {},
): UoaDeepTestComplianceClient => ({
  getKycStatus: async (identity, options) => {
    const path = '/org/kyc/status'
    const subjectAssertion = await assertionFor(settings, identity, path)
    const query: Record<string, string> = {}
    if (options?.orgId) query.org_id = options.orgId
    if (options?.userIds && options.userIds.length > 0) {
      query.user_ids = options.userIds.join(',')
    }
    return (await requestUoaOrganization(
      settings,
      path,
      { method: 'GET', query },
      { ...deps, subjectAssertion },
    )) as UoaKycStatusResponse
  },

  createKycSession: async (identity, returnUrl) => {
    const path = '/org/kyc/sessions'
    const subjectAssertion = await assertionFor(settings, identity, path)
    return (await requestUoaOrganization(
      settings,
      path,
      { method: 'POST', body: { return_url: returnUrl } },
      { ...deps, subjectAssertion },
    )) as { session_id: string; url: string; status: UoaKycState }
  },

  refreshKycStatus: async (identity) => {
    const path = '/org/kyc/refresh'
    const subjectAssertion = await assertionFor(settings, identity, path)
    return (await requestUoaOrganization(
      settings,
      path,
      { method: 'POST', body: {} },
      { ...deps, subjectAssertion },
    )) as { self: UoaSelfKycStatus }
  },

  getOrgContract: async (identity, orgId) => {
    const path = `/org/organisations/${encodeURIComponent(orgId)}/contracts/${DEEPTEST_CONTRACT_KEY}`
    const subjectAssertion = await assertionFor(settings, identity, path)
    return (await requestUoaOrganization(
      settings,
      path,
      { method: 'GET' },
      { ...deps, subjectAssertion },
    )) as UoaOrgContractStatusResponse
  },

  signOrgContract: async (identity, orgId, input) => {
    const path = `/org/organisations/${encodeURIComponent(orgId)}/contracts/${DEEPTEST_CONTRACT_KEY}/sign`
    const subjectAssertion = await assertionFor(settings, identity, path)
    return (await requestUoaOrganization(
      settings,
      path,
      {
        method: 'POST',
        body: {
          signer_role: input.signerRole,
          contract_version: input.contractVersion,
          authority_declared: true,
          scope_declared: true,
        },
      },
      { ...deps, subjectAssertion },
    )) as UoaOrgContractStatusResponse
  },

  askOrgContractSigner: async (identity, orgId, targetUserId) => {
    const path = `/org/organisations/${encodeURIComponent(orgId)}/contracts/${DEEPTEST_CONTRACT_KEY}/ask`
    const subjectAssertion = await assertionFor(settings, identity, path)
    return (await requestUoaOrganization(
      settings,
      path,
      { method: 'POST', body: { target_user_id: targetUserId } },
      { ...deps, subjectAssertion },
    )) as UoaOrgContractStatusResponse
  },
})

export const createUoaDeepTestComplianceClientFromEnv = (
  env: NodeJS.ProcessEnv = process.env,
  deps: UoaOrgRequestDeps = {},
): UoaDeepTestComplianceClient | null => {
  const settings = loadUoaDelegatedIdentitySettings(env)
  if (!settings) return null
  return createUoaDeepTestComplianceClient(
    { ...settings, assuranceResolver: deps.assuranceResolver },
    deps,
  )
}
