import { z } from 'zod'
import type { CrmRelationIdentity } from '@nessie/schemas'
import { HUBSPOT_API_VERSION } from '../hubspot-request.js'
import { CrmRecordError } from './provider.js'

export type HubSpotRequest = (url: URL, method?: string, body?: unknown) => Promise<unknown>
const origin = 'https://api.hubapi.com'
const Type = z.object({ category: z.enum(['HUBSPOT_DEFINED', 'USER_DEFINED']), typeId: z.number().int(),
  label: z.string().nullable() })
const Page = z.object({ results: z.array(z.object({ toObjectId: z.union([z.string(), z.number()]),
  associationTypes: z.array(Type) })), paging: z.object({ next: z.object({ after: z.string() }).optional(),
}).optional() })
export const hubSpotRelationId = (from: string, to: string, category: string, id: number) =>
  `${from}/${to}/${category}/${id}`
export const hubSpotRelationParts = (relation: CrmRelationIdentity) => {
  const parts = relation.id.split('/')
  if (parts.length !== 4 || parts[0] !== relation.fromObjectId || parts[1] !== relation.toObjectId
    || !['USER_DEFINED', 'HUBSPOT_DEFINED'].includes(parts[2] ?? '') || !/^\d+$/.test(parts[3] ?? '')) {
    throw new CrmRecordError(400, 'CRM_REFERENCE_INVALID')
  }
  return { category: parts[2]!, typeId: Number(parts[3]) }
}
export const hubSpotAssociationPage = async (request: HubSpotRequest, fromObject: string, fromId: string,
  toObject: string, cursor?: string) => {
  const url = new URL(`${origin}/crm/objects/${HUBSPOT_API_VERSION}/${encodeURIComponent(fromObject)}`
    + `/${encodeURIComponent(fromId)}/associations/${encodeURIComponent(toObject)}`)
  url.searchParams.set('limit', '100')
  if (cursor) url.searchParams.set('after', cursor)
  const page = Page.parse(await request(url))
  return { records: page.results, nextCursor: page.paging?.next?.after ?? null }
}
export const hubSpotRelationCatalog = async (request: HubSpotRequest, from: string, to: string) => {
  const base = `${origin}/crm/associations/${HUBSPOT_API_VERSION}`
  const labels = z.object({ results: z.array(Type) }).parse(await request(new URL(`${base}/${from}/${to}/labels`)))
  const limits = z.object({ results: z.array(z.object({ category: z.string(), typeId: z.number(),
    userEnforcedMaxToObjectIds: z.number().nullable().optional() })) })
    .parse(await request(new URL(`${base}/definitions/configurations/${from}/${to}`)))
  return labels.results.map((label): CrmRelationIdentity => ({
    id: hubSpotRelationId(from, to, label.category, label.typeId), key: String(label.typeId),
    label: label.label ?? `${from} → ${to}`, fromObjectId: from, toObjectId: to,
    cardinality: limits.results.some((limit) => limit.category === label.category && limit.typeId === label.typeId
      && limit.userEnforcedMaxToObjectIds === 1) ? 'many_to_one' : 'many_to_many',
  }))
}
export const mutateHubSpotRelation = async (request: HubSpotRequest, relation: CrmRelationIdentity,
  fromId: string, toId: string, operation: 'link' | 'unlink') => {
  const { category, typeId } = hubSpotRelationParts(relation)
  // Unlabelled defaults erase other labels when removed; they have no destructive command here.
  if (operation === 'unlink' && category === 'HUBSPOT_DEFINED' && relation.label === `${relation.fromObjectId} → ${relation.toObjectId}`) {
    throw new CrmRecordError(403, 'CRM_RELATION_PROTECTED')
  }
  const types: { category: string; typeId: number }[] = []
  let cursor: string | undefined; const seen = new Set<string>()
  for (let count = 0; count < 20; count++) {
    const page = await hubSpotAssociationPage(request, relation.fromObjectId!, fromId, relation.toObjectId!, cursor)
    const target = page.records.find((record) => String(record.toObjectId) === toId)
    if (target) { types.push(...target.associationTypes); break }
    if (!page.nextCursor) break
    if (seen.has(page.nextCursor) || count === 19) throw new CrmRecordError(409, 'CRM_RELATION_CHECK_INCOMPLETE')
    seen.add(page.nextCursor); cursor = page.nextCursor
  }
  const exists = types.some((type) => type.category === category && type.typeId === typeId)
  if (operation === 'unlink') {
    if (!exists) return { state: 'done' as const }
    await request(new URL(`${origin}/crm/associations/${HUBSPOT_API_VERSION}`
      + `/${relation.fromObjectId}/${relation.toObjectId}/batch/labels/archive`), 'POST', {
      inputs: [{ from: { id: fromId }, to: { id: toId },
        types: [{ associationCategory: category, associationTypeId: typeId }] }],
    })
  } else if (!exists) {
    await request(new URL(`${origin}/crm/objects/${HUBSPOT_API_VERSION}/${relation.fromObjectId}`
      + `/${encodeURIComponent(fromId)}/associations/${relation.toObjectId}/${encodeURIComponent(toId)}`), 'PUT',
    [...types, { category, typeId }].map((type) => ({ associationCategory: type.category,
      associationTypeId: type.typeId })))
  }
  return { state: 'done' as const }
}
