import type { PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { createUoaSmsRuntime } from './sms-uoa-runtime.js'
import { smsDestinationCountry } from './sms-provider-lookup.js'
import { SmsDomainError } from './sms-domain.js'
import type { SmsPrepaidAuthority } from './sms-prepaid.js'
import type { SmsProviderContext } from './sms-provider-request.js'

/** UOA-issued standing authority belongs to this exact agent access record and historical allocation. */
export const smsAgentPrepaidAuthority = async (prisma: PrismaClient, input: {
  organizationId: string; endpointId: string; agentId: string; provider: SmsProviderContext
}): Promise<SmsPrepaidAuthority> => {
  const machine = createUoaSmsRuntime()
  const allocation = await prisma.smsAllocation.findFirst({ where: { endpointId: input.endpointId,
    endedAt: null, endpoint: { organizationId: input.organizationId } } })
  const delegate = await prisma.commsEndpointAgentAccess.findUnique({ where: {
    endpointId_agentId: { endpointId: input.endpointId, agentId: input.agentId },
  } })
  const operations = allocation ? await prisma.smsOperation.findMany({ where: {
    organizationId: input.organizationId, numberId: allocation.numberId, kind: 'prepaid', state: 'active',
  }, orderBy: { createdAt: 'desc' } }) : []
  const schema = z.object({ resourceId: z.string(), allocationId: z.string(), grantId: z.string().nullable(),
    delegateId: z.string().nullable(), delegateRevision: z.string().nullable(), externalOrganizationId: z.string(),
    externalTeamId: z.string(), externalUserId: z.string() })
  const operation = operations.find((item) => {
    const value = schema.parse(item.input)
    return value.allocationId === allocation?.id && value.delegateId === delegate?.id
      && value.delegateRevision === delegate?.updatedAt.toISOString() && value.grantId
  })
  if (!machine || !allocation || !delegate || !operation) throw new SmsDomainError('PREPAID_AUTHORIZATION_REQUIRED')
  const frozen = schema.parse(operation.input)
  const scope = { grantId: frozen.grantId!, delegateId: delegate.id,
    organizationId: frozen.externalOrganizationId, teamId: frozen.externalTeamId, userId: frozen.externalUserId }
  return { ...machine, grantScope: { grantId: scope.grantId, delegateId: scope.delegateId },
    reserve: async (binding) => {
      const [current, currentOperation, currentAllocation] = await Promise.all([
        prisma.commsEndpointAgentAccess.findUnique({ where: { id: delegate.id } }),
        prisma.smsOperation.findUnique({ where: { id: operation.id } }),
        prisma.smsAllocation.findUnique({ where: { id: allocation.id } }),
      ])
      if (current?.updatedAt.toISOString() !== frozen.delegateRevision || currentOperation?.state !== 'active'
        || currentAllocation?.endedAt !== null || binding.resourceId !== frozen.resourceId
        || binding.allocationId !== frozen.allocationId || binding.grantId !== scope.grantId
        || binding.delegateId !== scope.delegateId) throw new SmsDomainError('PREPAID_SCOPE_CHANGED')
      const country = await smsDestinationCountry(input.provider, binding.to)
      await machine.reserveDelegated(binding, scope, country)
    } }
}
