import { PhoneNumberType, type AuthorizedActionContext } from '@nessie/schemas'
import {
  readSmsDirectory, resolveSelectedTeamManagement, readUoaOrganizationTeam, withUoaOrgRosterSubjectAssertion,
  phoneCountries, phoneDiscoveryContext, phoneInventory, smsCountryAddressPolicyReader, smsCountryGuidance,
  smsCustomerQuotes, smsRegulations, smsRegulatoryRequirements,
  SmsDomainError, type SmsActor, type CommsSmsRuntime,
} from '@nessie/team-admin'
import { namePersonalNumbers } from './sms-number-owners.js'
import { UoaBillingError } from '../uoa-billing-client.js'
import { createSmsActor, type SmsAuthorityDeps } from './sms-authority.js'

const teamNames = async (deps: SmsAuthorityDeps, actor: AuthorizedActionContext, selectedTeamId?: string) => {
  const org = await deps.prisma.organization.findUniqueOrThrow({ where: { id: actor.tenant.organizationId },
    select: { externalOrgId: true } })
  const refs = await deps.prisma.team.findMany({ where: org.externalOrgId ? {
    ...(selectedTeamId ? { id: selectedTeamId } : {}),
    externalOrgId: org.externalOrgId, externalTeamId: { not: null },
  } : { ...(selectedTeamId ? { id: selectedTeamId } : {}), project: { organizationId: actor.tenant.organizationId } },
  select: { id: true, name: true, externalTeamId: true } })
  const result: { id: string; name: string }[] = []
  for (const team of refs) {
    if (!org.externalOrgId) {
      if (!team.name) throw new SmsDomainError('NOT_FOUND', 404)
      result.push({ id: team.id, name: team.name }); continue
    }
    try {
      const live = await readUoaOrganizationTeam({ externalOrgId: org.externalOrgId,
        externalTeamId: team.externalTeamId! }, await withUoaOrgRosterSubjectAssertion(
        org.externalOrgId, actor.actionContext.uoaIdentity, { assuranceResolver: deps.uoaAssuranceResolver }))
      result.push({ id: team.id, name: live.name })
    } catch { /* A disabled/deleted/unavailable target cannot be offered for allocation. */ }
  }
  return result
}

export const readSmsStatus = async (deps: SmsAuthorityDeps, sms: CommsSmsRuntime | null,
  actor: AuthorizedActionContext) => {
  let quotation = 'unavailable'
  // Quotation only means something for a configured provider; an unconfigured server answers at once.
  if (sms) {
    try {
      const billing = sms.billingForActor ? () => sms.billingForActor!(actor)
        : (await createSmsActor(deps, actor)).billing
      if (billing) { await billing(); quotation = 'available' }
    } catch { /* Unavailable authority. */ }
  }
  return { configured: sms !== null, quotation,
    hostedIdentity: 'unavailable', geoPermissionManagement: 'console' }
}

export const readSmsAdminDirectory = async (deps: SmsAuthorityDeps, runtime: CommsSmsRuntime,
  context: AuthorizedActionContext, actor: SmsActor, selectedTeamId?: string) =>
  namePersonalNumbers(deps.prisma, context, await readSmsDirectory(runtime, actor,
    await teamNames(deps, context, selectedTeamId), undefined, selectedTeamId), selectedTeamId)

export const readSmsTeamDirectory = async (deps: SmsAuthorityDeps, runtime: CommsSmsRuntime,
  actor: AuthorizedActionContext, teamId: string) => {
  if (actor.tenant.teamId !== teamId) throw new SmsDomainError('NOT_FOUND', 404)
  const permissions = await resolveSelectedTeamManagement(deps.prisma, actor,
    { assuranceResolver: deps.uoaAssuranceResolver })
  if (!permissions.isTeamMember || permissions.teamId !== teamId) {
    throw new SmsDomainError('NOT_FOUND', 404)
  }
  const directory = await readSmsDirectory(runtime, await createSmsActor(deps, actor),
    await teamNames(deps, actor, teamId), teamId)
  const named = await namePersonalNumbers(deps.prisma, actor, directory, teamId)
  return { ...named, numbers: named.numbers.map((number) => ({ ...number,
    canManage: permissions.canManageTeam && permissions.isTeamMember && permissions.teamId === teamId,
  })) }
}

export const readSmsCountries = async (runtime: CommsSmsRuntime) =>
  (await phoneCountries(phoneDiscoveryContext(runtime.provider))).map((country) => ({
    ...country, addressPolicy: 'unknown', state: 'unknown',
    reason: 'Select the country to verify current business requirements',
    source: smsCountryGuidance(country.country), checkedAt: new Date().toISOString(), applicationId: null,
    requirements: [],
  }))

export const readSmsEligibility = async (runtime: CommsSmsRuntime, countryCode: string,
  numberType: PhoneNumberType = 'mobile') => {
  const provider = phoneDiscoveryContext(runtime.provider)
  const country = (await phoneCountries(provider)).find((item) => item.country === countryCode)
  if (!country) throw new SmsDomainError('NOT_FOUND', 404)
  let requirements: ReturnType<typeof smsRegulatoryRequirements>['requirements'] = []
  const readPolicy = smsCountryAddressPolicyReader(provider, country.country)
  let addressPolicy: Awaited<ReturnType<typeof readPolicy>> = 'unknown'
  let state = 'unknown'
  try {
    const regulations = await smsRegulations(provider, country.country, numberType)
    if (regulations.length <= 1) addressPolicy = await readPolicy(numberType, regulations[0] ?? null)
    if (regulations.length === 1) {
      requirements = smsRegulatoryRequirements(regulations[0]!).requirements
      state = 'application'
    } else if (!regulations.length && numberType === 'mobile' && await runtime.noBundleRequired(country.country)) {
      state = 'ready'
    }
  } catch { state = 'unavailable' }
  return { ...country, numberType, addressPolicy, state,
    reason: state === 'application' ? 'Complete the current business requirements'
    : state === 'ready' ? 'No regulatory bundle required under a verified provider rule'
      : 'Current requirements could not be established', source: smsCountryGuidance(country.country),
  checkedAt: new Date().toISOString(), applicationId: null, requirements }
}

export const lookupSmsBusinessRegister = async (runtime: CommsSmsRuntime, country: string, number: string) => ({
  match: await runtime.businessRegisters?.lookup(country, number) ?? null,
})

export const readSmsInventory = async (runtime: CommsSmsRuntime, actor: SmsActor, applicationId: string,
  digits: string | undefined, allowCalls: boolean) => {
  const application = await runtime.prisma.smsApplication.findFirst({ where: {
    id: applicationId, business: { organizationId: actor.organizationId },
  } })
  if (!application) throw new SmsDomainError('NOT_FOUND', 404)
  const numberType = PhoneNumberType.parse(application.numberType)
  const numbers = await phoneInventory(phoneDiscoveryContext(runtime.provider), application.country,
    numberType, digits, allowCalls)
  let quotes: Awaited<ReturnType<typeof smsCustomerQuotes>> = []
  let quotationIssue: 'BILLING_REGION_REQUIRED' | 'NUMBER_TYPE_PRICE_REQUIRED' | null = null
  if (actor.billing) {
    try { quotes = await smsCustomerQuotes({ provider: runtime.provider,
      authority: (await actor.billing()).authority,
      organizationId: actor.organizationId, country: application.country, numberType })
    } catch (error) {
      // Honest quotation unavailable; a missing billing region is the one reason the person can fix here.
      if (error instanceof UoaBillingError && error.code === 'BILLING_REGION_REQUIRED') {
        quotationIssue = 'BILLING_REGION_REQUIRED'
      } else if (error instanceof UoaBillingError && error.code === 'BILLING_SMS_MONTHLY_PRICE_REQUIRED') {
        quotationIssue = 'NUMBER_TYPE_PRICE_REQUIRED'
      }
    }
  }
  return { numbers, monthlyQuote: quotes.find((quote) => quote.direction === 'monthly') ?? null,
    messageQuotes: quotes.filter((quote) => quote.direction !== 'monthly'),
    quotation: quotes.length ? 'available' : 'unavailable', quotationIssue }
}
