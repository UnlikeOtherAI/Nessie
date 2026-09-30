import { safeFetch } from '@nessie/runtime'
import { type HubSpotSyncGroup } from '@nessie/schemas'
import { z } from 'zod'

import { HubSpotHttpError, requestHubSpot } from '../comms/hubspot-request.js'
import { associationTargets } from './relationships.js'
import { hubSpotStages, withHubSpotPipeline } from './pipelines.js'
import {
  HUBSPOT_REFERENCE,
  HubSpotRecordSchema,
  HubSpotSyncError,
  isActivity,
  type SchemaField,
  type SyncProvider,
  type SyncRecord,
} from './protocol.js'

const Page = z.object({
  results: z.array(HubSpotRecordSchema),
  paging: z
    .object({
      next: z.object({ after: z.union([z.string(), z.number()]) }).optional(),
    })
    .optional(),
})
const Property = z
  .object({
    name: z.string(),
    label: z.string(),
    type: z.string(),
    fieldType: z.string(),
    hasUniqueValue: z.boolean().optional(),
    options: z
      .array(z.object({ value: z.string(), label: z.string(), hidden: z.boolean().optional() }))
      .default([]),
    modificationMetadata: z.object({ readOnlyValue: z.boolean().optional() }).optional(),
  })
  .passthrough()
const CUSTOMER_GROUPS: HubSpotSyncGroup[] = ['contacts', 'companies', 'deals', 'tickets']
const EMAIL_PROPERTIES = ['hs_email_headers', 'hs_email_html', 'hs_attachment_ids', 'hs_email_text']
const LABELS: Record<HubSpotSyncGroup, string[]> = {
  contacts: ['firstname', 'lastname'],
  companies: ['name'],
  deals: ['dealname'],
  tickets: ['subject'],
  tasks: ['hs_task_subject'],
  notes: [],
  calls: ['hs_call_title'],
  meetings: ['hs_meeting_title'],
  emails: ['hs_email_subject'],
}
const fieldsFor = (group: HubSpotSyncGroup, fields: string[], content = true): string[] => [
  ...new Set([
    ...fields.filter((field) => field !== 'hubspot_email_metadata'),
    ...LABELS[group],
    ...(group === 'emails' && content ? EMAIL_PROPERTIES : []),
    ...(group === 'contacts' ? ['company'] : []),
  ]),
]
const metadataProperties = (values: Record<string, unknown>): Record<string, unknown> => {
  const properties = { ...values }
  if ('hubspot_email_metadata' in properties) {
    const meta = z
      .object({ headers: z.unknown(), html: z.string(), attachmentIds: z.array(z.string()) })
      .parse(properties.hubspot_email_metadata)
    delete properties.hubspot_email_metadata
    properties.hs_email_headers =
      typeof meta.headers === 'string' ? meta.headers : JSON.stringify(meta.headers)
    properties.hs_email_html = meta.html
    properties.hs_attachment_ids = meta.attachmentIds.join(';')
  }
  return properties
}

export const throwHubSpotSyncFailure = (error: unknown): never => {
  if (error instanceof HubSpotHttpError) {
    throw new HubSpotSyncError(
      error.status === 429
        ? 'HUBSPOT_RATE_LIMITED'
        : error.status === 401
          ? 'HUBSPOT_RECONNECT_REQUIRED'
          : error.status === 403
            ? 'HUBSPOT_SCOPE_REQUIRED'
            : 'HUBSPOT_UPSTREAM_ERROR',
      502,
      error.retryAfterSeconds,
    )
  }
  throw error
}

/** Fixed-origin CRM transport; creating an email logs history and never sends mail. */
export const createHubSpotSyncProvider = (
  accessToken: string,
  fetchImpl: typeof safeFetch = safeFetch,
  beforeWrite?: () => Promise<void>,
): SyncProvider => {
  const request = async (path: string, method = 'GET', body?: unknown): Promise<unknown> => {
    try {
      if (beforeWrite && method !== 'GET' && !path.endsWith('/search')) await beforeWrite()
      return await requestHubSpot({
        accessToken,
        url: new URL(`https://api.hubapi.com${path}`),
        method,
        body,
        fetchImpl,
      })
    } catch (error) {
      throwHubSpotSyncFailure(error)
    }
  }
  const record = (raw: unknown, group: HubSpotSyncGroup, content = true): SyncRecord => {
    const parsed = HubSpotRecordSchema.parse(raw)
    const values: Record<string, unknown> = { ...parsed.properties }
    if (parsed.archived) throw new HubSpotSyncError('RECORD_ARCHIVED')
    if (group === 'emails' && content) {
      if (
        parsed.properties.hs_email_headers === undefined ||
        parsed.properties.hs_email_headers === null ||
        parsed.properties.hs_email_html ===
          'The content of this email has been redacted. To include it in the response, your app must require the sales-email-read scope.'
      ) {
        throw new HubSpotSyncError('EMAIL_CONTENT_UNAVAILABLE')
      }
      const headers = parsed.properties.hs_email_headers ?? '{}'
      let decoded: unknown
      try {
        decoded = JSON.parse(headers)
      } catch {
        throw new HubSpotSyncError('EMAIL_HEADERS_INVALID')
      }
      values.hubspot_email_metadata = {
        headers: decoded,
        html: parsed.properties.hs_email_html ?? '',
        attachmentIds: (parsed.properties.hs_attachment_ids ?? '').split(';').filter(Boolean),
      }
      if (!parsed.properties.hs_email_text && parsed.properties.hs_email_html) {
        // Preserve HTML in metadata, without guessing a text conversion.
        values.hs_email_text = ''
      }
    }
    return {
      side: 'hubspot',
      id: parsed.id,
      label:
        LABELS[group]
          .map((key) => parsed.properties[key])
          .filter(Boolean)
          .join(' ') || `#${parsed.id}`,
      stamp: parsed.updatedAt,
      values,
      visibility: 'team',
      redacted: [],
      raw: parsed,
    }
  }
  const page = (raw: unknown, group: HubSpotSyncGroup, content = true) => {
    const parsed = Page.parse(raw)
    return {
      records: parsed.results
        .filter((entry) => !entry.archived)
        .map((entry) => record(entry, group, content)),
      nextCursor: parsed.paging?.next?.after === undefined ? null : String(parsed.paging.next.after),
    }
  }
  const get = async (group: HubSpotSyncGroup, id: string, fields: string[]) => {
    const params = new URLSearchParams({ properties: fieldsFor(group, fields).join(',') })
    const raw = await request(`/crm/v3/objects/${group}/${encodeURIComponent(id)}?${params}`)
    if (!raw || HubSpotRecordSchema.parse(raw).archived) return null
    return record(raw, group)
  }
  const search = async (group: HubSpotSyncGroup, fields: string[], extra: Record<string, unknown>) =>
    page(
      await request(`/crm/v3/objects/${group}/search`, 'POST', {
        properties: fieldsFor(group, fields),
        limit: 25,
        ...extra,
      }),
      group,
    )
  return {
    side: 'hubspot',
    async schema(group): Promise<SchemaField[]> {
      const result = z
        .object({ results: z.array(Property) })
        .parse(await request(`/crm/v3/properties/${group}`))
      const fields = result.results.map((property) => ({
        key: property.name,
        label: property.label,
        type: property.type,
        multi: property.fieldType === 'checkbox',
        required: false,
        unique: property.hasUniqueValue ?? false,
        writable: !property.modificationMetadata?.readOnlyValue && property.name !== 'hubspot_owner_id',
        options: property.options
          .filter((option) => !option.hidden)
          .map((option) => ({ id: option.value, label: option.label })),
      }))
      if (group === 'emails')
        fields.push({
          key: 'hubspot_email_metadata',
          label: 'Email headers, HTML and attachment references',
          type: 'json',
          multi: false,
          required: false,
          writable: true,
          unique: false,
          options: [],
        })
      if (group === 'deals' || group === 'tickets') {
        const stages = await hubSpotStages(request, group)
        const field = fields.find(
          (attr) => attr.key === (group === 'deals' ? 'dealstage' : 'hs_pipeline_stage'),
        )
        if (field) field.options = stages.map(({ id, label }) => ({ id, label }))
      }
      return fields
    },
    get,
    async list(group, _fields, cursor) {
      const params = new URLSearchParams({
        limit: '25',
        properties: fieldsFor(group, [], false).join(','),
        ...(cursor ? { after: cursor } : {}),
      })
      return page(await request(`/crm/v3/objects/${group}?${params}`), group, false)
    },
    search: (group, query, fields) => search(group, fields, { query }),
    find: (group, propertyName, value, fields) =>
      search(group, fields, {
        filterGroups: [{ filters: [{ propertyName, operator: 'EQ', value }] }],
      }),
    async prepareReference(group) {
      if (!CUSTOMER_GROUPS.includes(group)) return
      const current = await request(`/crm/v3/properties/${group}/${HUBSPOT_REFERENCE}`)
      if (current) {
        const property = Property.parse(current)
        if (
          property.type !== 'string' ||
          !property.hasUniqueValue ||
          property.modificationMetadata?.readOnlyValue
        ) {
          throw new HubSpotSyncError('HUBSPOT_REFERENCE_INCOMPATIBLE')
        }
        return
      }
      if (!(await request(`/crm/v3/properties/${group}/groups/nessie_sync`))) {
        await request(`/crm/v3/properties/${group}/groups`, 'POST', {
          name: 'nessie_sync',
          label: 'Nessie sync',
          displayOrder: -1,
        })
      }
      await request(`/crm/v3/properties/${group}`, 'POST', {
        name: HUBSPOT_REFERENCE,
        label: 'DeepCRM sync reference',
        description: 'DeepCRM record ID for replay-safe sync',
        type: 'string',
        fieldType: 'text',
        groupName: 'nessie_sync',
        hasUniqueValue: true,
      })
    },
    async create(group, values, reference, _operationKey, about) {
      const properties = await withHubSpotPipeline(request, group, metadataProperties(values))
      let id: string
      if (CUSTOMER_GROUPS.includes(group)) {
        const result = z.object({ results: z.array(HubSpotRecordSchema) }).parse(
          await request(`/crm/v3/objects/${group}/batch/upsert`, 'POST', {
            inputs: [
              {
                id: reference,
                idProperty: HUBSPOT_REFERENCE,
                properties: { ...properties, [HUBSPOT_REFERENCE]: reference },
              },
            ],
          }),
        )
        if (result.results.length !== 1) throw new HubSpotSyncError('HUBSPOT_DELIVERY_UNKNOWN')
        id = result.results[0]!.id
      } else {
        if (isActivity(group) && !about.length) throw new HubSpotSyncError('ACTIVITY_CUSTOMER_REQUIRED')
        const result = HubSpotRecordSchema.parse(
          await request(`/crm/v3/objects/${group}`, 'POST', { properties }),
        )
        id = result.id
      }
      const created = await get(group, id, Object.keys(values))
      if (!created) throw new HubSpotSyncError('HUBSPOT_DELIVERY_UNKNOWN')
      return created
    },
    async update(group, current, values) {
      await request(`/crm/v3/objects/${group}/${encodeURIComponent(current.id)}`, 'PATCH', {
        properties: await withHubSpotPipeline(request, group, metadataProperties(values)),
      })
      const updated = await get(group, current.id, Object.keys(current.values))
      if (!updated) throw new HubSpotSyncError('HUBSPOT_DELIVERY_UNKNOWN')
      return updated
    },
    async associations(group, id) {
      const associations: Array<{ group: HubSpotSyncGroup; id: string }> = []
      for (const target of associationTargets(group)) {
        let after: string | undefined
        for (let count = 0; count < 20; count += 1) {
          const params = new URLSearchParams({ limit: '100', ...(after ? { after } : {}) })
          const result = z
            .object({
              results: z.array(z.object({ toObjectId: z.union([z.string(), z.number()]) })),
              paging: z
                .object({ next: z.object({ after: z.union([z.string(), z.number()]) }).optional() })
                .optional(),
            })
            .parse(
              await request(
                `/crm/v4/objects/${group}/${encodeURIComponent(id)}/associations/${target}?${params}`,
              ),
            )
          associations.push(
            ...result.results.map((entry) => ({ group: target, id: String(entry.toObjectId) })),
          )
          if (!result.paging?.next) break
          if (count === 19) throw new HubSpotSyncError('ASSOCIATIONS_INCOMPLETE')
          after = String(result.paging.next.after)
        }
      }
      return associations
    },
    async link(from, to) {
      await request(
        `/crm/v4/objects/${from.group}/${encodeURIComponent(from.id)}/associations/default/${to.group}/${encodeURIComponent(to.id)}`,
        'PUT',
      )
    },
  }
}
