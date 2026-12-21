import { z } from 'zod'
import { SmsBusinessSchema, SmsApplicationSchema, SmsNumberSchema } from '@nessie/schemas'
import type { SmsActor, SmsDomainDeps } from './sms-domain.js'
import { requireSmsAdmin } from './sms-domain.js'
import { smsRegulatoryRequirements } from './sms-regulatory-requirements.js'
import { smsApplicant } from './sms-applicant-fields.js'
import { SmsRegulationSchema } from './sms-provider-regulatory.js'
import { smsReadMessagingService, smsListServiceNumbers } from './sms-provider-messaging.js'

const strings = z.record(z.string())
const verification = { state: 'not-required', mode: 'manual', url: null, qrImage: null, expiresAt: null,
  provider: 'Twilio', detail: 'No separate hosted identity requirement is established by this supported regulation' }

// A service can own several numbers on this page. Share its two provider reads
// within this directory request only, and filter membership before projecting it.
const directoryServices = (deps: SmsDomainDeps, organizationId: string, selected?: Set<string | null>) => {
  const read = async (serviceSid: string) => {
    const [service, members] = await Promise.all([
      smsReadMessagingService(deps.provider, serviceSid),
      smsListServiceNumbers(deps.provider, serviceSid),
    ])
    const visible = selected ?? new Set((await deps.prisma.smsNumber.findMany({
      where: { organizationId, serviceSid }, select: { providerSid: true },
    })).map(row => row.providerSid))
    return {
      serviceName: service.friendly_name,
      serviceNumbers: members.filter(member => visible.has(member.sid)).map(member => member.phone_number),
    }
  }
  const services = new Map<string, ReturnType<typeof read>>()
  return (serviceSid: string) => {
    const existing = services.get(serviceSid)
    if (existing) return existing
    const result = read(serviceSid)
    services.set(serviceSid, result)
    return result
  }
}

/** The acquisition view keeps organization legal evidence and can limit allocated numbers to one team. */
export const readSmsDirectory = async (deps: SmsDomainDeps, actor: SmsActor,
  teams: { id: string; name: string }[], teamId?: string, acquisitionTeamId?: string) => {
  if (!teamId) await requireSmsAdmin(deps.prisma, actor)
  const numbers = await deps.prisma.smsNumber.findMany({ where: { organizationId: actor.organizationId,
    ...(teamId ? { allocations: { some: { endedAt: null, endpoint: { teamId } } } } : {}),
    ...(acquisitionTeamId ? { allocations: { none: {
      endedAt: null, endpoint: { teamId: { not: acquisitionTeamId } },
    } } } : {}),
  }, include: { business: true, allocations: { where: { endedAt: null }, include: {
    voiceBinding: { include: { agent: { select: { id: true, name: true } } } },
    endpoint: { include: { agentAccess: { select: { mode: true, agent: { select: { id: true, name: true } } },
      orderBy: { updatedAt: 'desc' }, take: 1 } } },
  } }, operations: { where: { kind: { in: ['acquire', 'release', 'routing'] } },
    orderBy: { createdAt: 'desc' }, take: 1 } } })
  const readService = directoryServices(deps, actor.organizationId,
    teamId || acquisitionTeamId ? new Set(numbers.map(number => number.providerSid)) : undefined)
  const projectedNumbers = await Promise.all(numbers.map(async (number) => {
    const allocation = number.allocations[0], agent = allocation?.endpoint.agentAccess[0]?.agent
    const voice = allocation?.voiceBinding
    const business = strings.parse(number.business.details)
    const { serviceName, serviceNumbers } = number.serviceSid && number.accountSid === deps.provider.config.accountSid
      ? await readService(number.serviceSid) : { serviceName: '', serviceNumbers: [] }
    const candidates = !teamId && number.serviceSid
      ? await deps.readDestinationCandidates?.({ numberId: number.id, serviceSid: number.serviceSid }) ?? [] : []
    return SmsNumberSchema.parse({
      id: number.id, revision: number.revision, number: number.number, name: number.name,
        description: number.description,
      country: number.country, businessId: number.businessId, businessName: business.name ?? business.business_name ?? '',
      applicationId: number.applicationId, teamId: allocation?.endpoint.teamId ?? null,
      teamName: teams.find((team) => team.id === allocation?.endpoint.teamId)?.name ?? null,
      agentId: teamId ? agent?.id ?? null : null, agentName: teamId ? agent?.name ?? null : null,
      automaticReplies: Boolean(teamId) && allocation?.endpoint.agentAccess[0]?.mode === 'auto',
      smsCapable: number.smsCapable, voiceCapable: number.voiceCapable,
      voiceAllowed: number.voiceAllowed,
      personalOwnerSubject: allocation?.personalOwnerSub ?? null,
      personalOwnerName: null,
      voiceAgentId: teamId ? voice?.agentId ?? null : null,
      voiceAgentName: teamId ? voice?.agent.name ?? null : null,
      voiceInboundEnabled: Boolean(teamId && voice?.inboundEnabled),
      voiceOutboundEnabled: Boolean(teamId && voice?.outboundEnabled),
      voiceRevision: teamId ? voice?.revision ?? null : null,
      status: number.status, monthlyQuote: null, routingReady: number.routingReady,
      registrationReady: number.registrationReady, serviceName,
      serviceNumbers, smartEncoding: number.smartEncoding,
      validityPeriod: number.validityPeriod,
      destinations: [...new Set([...candidates, ...number.destinations])].map((country) => ({
        country, name: country, enabled: number.destinations.includes(country),
        providerState: candidates.includes(country) ? 'ready' : 'unknown', twoWay: 'carrier',
      })), canManage: !teamId, operation: number.operations[0] && number.operations[0].state !== 'succeeded' ? {
        id: number.operations[0].id, kind: number.operations[0].kind, state: number.operations[0].state,
      } : null,
    })
  }))
  // Team administration sees only allocated numbers, never org legal evidence or applications.
  if (teamId) return { businesses: [], numbers: projectedNumbers, applications: [], teams }
  const businesses = await deps.prisma.smsBusiness.findMany({ where: { organizationId: actor.organizationId },
    include: { documents: true, addresses: true, applications: { include: { numbers: { select: { id: true } },
      operations: { where: { kind: 'submission' },
        orderBy: { createdAt: 'desc' }, take: 1 },
    } } } })
  const projectedBusinesses = businesses.map((business) => {
    const details = strings.parse(business.details)
    return SmsBusinessSchema.parse({ id: business.id, revision: business.revision,
      name: details.name ?? details.business_name ?? '', country: details.country ?? '',
      registration: details.registration ?? details.business_registration_number ?? '',
      address: details.address ?? '', city: details.city ?? '', postalCode: details.postalCode ?? details.postal_code ?? '',
      website: details.website ?? '', representative: details.representative ?? '', email: details.email ?? '',
      archived: business.archived, documents: business.documents.map((document) => {
        const attributes = z.record(z.unknown()).parse(document.attributes)
        if (Array.isArray(attributes.address_sids)) {
          attributes.address_sids = attributes.address_sids.flatMap((sid) => {
            const address = business.addresses.find((entry) => entry.providerSid === sid)
            return address ? [address.id] : []
          })
        }
        return {
        id: document.id, name: document.name, kind: document.kind, status: document.status,
        uploadedAt: document.uploadedAt.toISOString(), reason: null, attributes,
        hasFile: document.attachmentId !== null,
      } }), addresses: business.addresses.map((address) => ({
        ...strings.parse(address.details), id: address.id, state: address.state, operationId: address.operationId,
      })),
    })
  })
  const visibleNumberIds = new Set(projectedNumbers.map(number => number.id))
  const applications = businesses.flatMap((business) => business.applications.map((application) => {
    const requirements = application.regulationSid ? smsRegulatoryRequirements(SmsRegulationSchema.parse({
      sid: application.regulationSid, iso_country: application.country, number_type: application.numberType,
      end_user_type: 'business', requirements: application.requirements,
    }), smsApplicant({ operatorOrganizationId: deps.operatorOrganizationId, organizationId: actor.organizationId,
      businessDetails: business.details })).requirements : []
    return SmsApplicationSchema.parse({
      id: application.id, revision: application.revision, businessId: application.businessId,
        country: application.country, numberType: application.numberType,
      status: application.status, fields: application.fields, documentIds: application.documentIds, requirements,
      contactEmail: application.contactEmail,
      operation: application.operations[0] && application.operations[0].state !== 'succeeded' ? {
        id: application.operations[0].id,
        kind: application.operations[0].kind, state: application.operations[0].state } : null,
      issues: application.issues, submittedAt: application.submittedAt?.toISOString() ?? null,
      updatedAt: application.updatedAt.toISOString(), validUntil: application.validUntil?.toISOString() ?? null,
      numberId: application.numbers.find((number) =>
        !acquisitionTeamId || visibleNumberIds.has(number.id))?.id ?? null,
      verification, history: [],
    })
  }))
  return { businesses: projectedBusinesses, numbers: projectedNumbers, applications, teams }
}
