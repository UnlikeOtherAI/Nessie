import { currentBrowserSignals, detectBillingRegion } from '../../../../admin/src/facades/billing/region-detection'
import { FAMILY_SETUP_PATH } from '../../../../admin/src/lib/family-sign-up'
import type { MeResponse } from '../contract'
import type { TeamIds } from '../links/classify'
import { fieldsOf, readData, ReadRefusedError, textOf } from '../navigation/read'
import type { SessionRequest } from '../session/request'
import { problemText, type SignInCopy } from './copy'
import { problemOfError } from './problems'

/** An organisation starts with one team. A family is an organisation nobody sees, with one team for the family. */
export type NewTeamKind = 'team' | 'organisation' | 'family'

/** The three regions in the order they are offered, each with the currency it bills in. */
export const REGIONS = [
  { region: 'UK', currency: 'GBP' }, { region: 'US', currency: 'USD' }, { region: 'EUROPE', currency: 'EUR' },
] as const
export type Region = typeof REGIONS[number]['region']

export type NewTeam = {
  kind: NewTeamKind
  name: string
  /** Empty lets the service that owns addresses make one. */
  address: string
  region: Region
  /** One per intent, kept across its retries: a second try returns what the first one made. */
  idempotencyKey: string
  language: string
}

const REGION_UNSET_PATH = '/admin/billing?billing_region=unset'
const REGION_CREATED_PATH = '/admin/billing?billing_region=created'

/** The region this person is probably billed in, until they choose. */
export const detectedRegion = (me: MeResponse): Region =>
  detectBillingRegion({ detectedCountry: me.detectedCountry, browser: currentBrowserSignals() })

/** Owners and admins of an organisation may add teams to it (`isAdminRole` in the schemas). */
export const addsTeams = (role: string): boolean => role === 'owner' || role === 'admin'

/** What a person can make here. A team needs an owner or an admin of the open organisation. */
export const kindsFor = (app: 'nessie' | 'family', mayAddTeam: boolean): NewTeamKind[] =>
  app === 'family' ? ['family'] : mayAddTeam ? ['team', 'organisation'] : ['organisation']

/** Asks for the team. What it returns is not open yet. */
export const requestTeam = async (request: SessionRequest, draft: NewTeam): Promise<TeamIds> => {
  const { kind, address, idempotencyKey, language, name } = draft
  const path = `/api/v1/identity/teams/${kind === 'team' ? 'teams' : 'organizations'}`
  const created = fieldsOf(await readData(request, path, {
    method: 'POST',
    body: {
      name: name.trim(), idempotencyKey,
      ...(kind !== 'family' && address ? { slug: address } : {}),
      ...(kind === 'team' ? {} : { language }),
      ...(kind === 'family' ? { interface: 'family' } : {}),
    },
  }))
  const organizationId = textOf(created.externalOrgId)
  const teamId = textOf(created.externalTeamId)
  if (!organizationId || !teamId) throw new Error('A new team came back without its ids.')
  return { organizationId, teamId }
}

/** Where a new team opens when nothing more can be done on the way, such as after a restart of the app. */
export const landingOf = (kind: NewTeamKind): string | undefined =>
  kind === 'team' ? undefined : kind === 'family' ? FAMILY_SETUP_PATH : REGION_UNSET_PATH

/**
 * Sets the region of a new organisation as its owner, so in its own session,
 * and says where the person goes. Nothing is rolled back when it cannot be
 * set: Credits and billing asks for it and says why.
 */
export const settleNewTeam = async (
  request: SessionRequest, { kind, region }: NewTeam, report: (error: unknown) => void,
): Promise<string | undefined> => {
  if (kind === 'team') return undefined
  try {
    await readData(request, '/api/v1/billing-platform/billing/region', { method: 'POST', body: { region } })
  } catch (error) {
    report(error)
    return landingOf(kind)
  }
  return kind === 'family' ? FAMILY_SETUP_PATH : REGION_CREATED_PATH
}

export const newTeamError = (error: unknown, copy: SignInCopy): string => {
  if (error instanceof ReadRefusedError && error.code === 'ORG_SLUG_TAKEN') return copy.address.taken
  const problem = problemOfError(error)
  return problem.reason === 'failed' ? copy.create.failed : problemText(copy, problem)
}

/**
 * What the service will probably make of a name. It decides nothing: only the
 * service's own answer says whether an address can be used.
 */
export const suggestedAddress = (name: string): string => name.trim().toLowerCase().normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  .slice(0, 63).replace(/-+$/, '')

export type AddressAnswer = 'available' | 'unknown' | keyof Omit<
  SignInCopy['address'], 'checking' | 'available' | 'label' | 'explanation' | 'example'>

const REFUSALS: Readonly<Record<string, AddressAnswer>> = {
  taken: 'taken', too_short: 'tooShort', too_long: 'tooLong', charset: 'charset',
  double_hyphen: 'doubleHyphen', all_digits: 'allDigits', reserved: 'reserved',
}

/**
 * `unknown` is no refusal: creating it is then the real answer. The address
 * of a team is free or taken within its organisation.
 */
export const checkAddress = async (
  request: SessionRequest, kind: 'team' | 'organisation', address: string, organizationId: string | null,
): Promise<AddressAnswer> => {
  const query = new URLSearchParams({ slug: address, scope: kind })
  if (kind === 'team' && organizationId) query.set('orgId', organizationId)
  const { available, reason } = fieldsOf(await readData(request, `/api/v1/identity/teams/slug-available?${query}`))
  return available === true ? 'available' : available === false ? REFUSALS[textOf(reason)] ?? 'taken' : 'unknown'
}
