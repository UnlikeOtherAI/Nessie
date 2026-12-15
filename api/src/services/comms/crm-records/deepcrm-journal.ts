import { z } from 'zod'
import type { CrmJournalInput, CrmJournalPage, CrmRelationshipContext } from '@nessie/schemas'
import type { DeepCrmHumanCall } from '@nessie/mcp-manage'
import type { CrmAuthorityCatalog } from './authority-provider.js'
import { deepCrmMutation, deepCrmPayload } from './deepcrm-transport.js'
import { CrmRecordError } from './provider.js'

const Timeline = z.object({
  items: z.array(z.object({
    kind: z.enum(['activity', 'note']),
    occurred_at: z.string().datetime({ offset: true }),
    record: z.object({ id: z.string(), object_type: z.string(), data: z.record(z.unknown()),
      redacted_attributes: z.array(z.string()) }),
  })).max(100),
  next_cursor: z.string().nullable(),
})
const Links = z.object({
  links: z.array(z.object({
    link: z.object({ id: z.string(), relation_type: z.string(), from_record_id: z.string(),
      to_record_id: z.string(), active_until: z.string().nullable() }),
    related: z.object({ id: z.string(), object_type: z.string(), display_name: z.string() }),
  })).max(100),
  next_cursor: z.string().nullable(),
})

/** Native reads keep DeepCRM's record and attribute policy in charge. */
export const createDeepCrmJournal = (call: DeepCrmHumanCall, catalog: () => Promise<CrmAuthorityCatalog>) => ({
  async timeline(recordId: string, query: { cursor?: string; limit: number }): Promise<CrmJournalPage> {
    const current = await catalog()
    const page = Timeline.parse(deepCrmPayload(await call('crm_record_timeline', {
      id: recordId, hops: 0, kinds: ['activity', 'note'], limit: query.limit,
      ...(query.cursor ? { cursor: query.cursor } : {}),
    })))
    return { items: page.items.map(item => {
      if (item.record.object_type !== item.kind) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      const value = (key: string) => item.record.redacted_attributes.includes(key)
        ? null : typeof item.record.data[key] === 'string' ? item.record.data[key] as string : null
      const objectId = current.objects.find(object => object.key === item.record.object_type)?.id
      return { id: item.record.id, ...(objectId ? { objectId } : {}), kind: item.kind, occurredAt: item.occurred_at,
        activityKind: item.kind === 'activity' ? value('kind') : null,
        title: value(item.kind === 'note' ? 'title' : 'subject'), body: value('body'),
        redacted: item.record.redacted_attributes.length > 0 }
    }), nextCursor: page.next_cursor }
  },
  log(recordId: string, entry: CrmJournalInput) {
    return deepCrmMutation(call)(entry.kind === 'note' ? 'crm_note_add' : 'crm_activity_log', {
      ...(entry.kind === 'note' ? { title: entry.title } :
        { kind: entry.kind, subject: entry.title, occurred_at: entry.occurredAt }),
      body: entry.body, about: [recordId], idempotency_key: entry.idempotencyKey,
    })
  },
  async context(recordId: string, query: { cursor?: string; limit: number }): Promise<CrmRelationshipContext> {
    const current = await catalog()
    const page = Links.parse(deepCrmPayload(await call('crm_links_list', {
      record_id: recordId, direction: 'both', include_history: false, limit: query.limit,
      ...(query.cursor ? { cursor: query.cursor } : {}),
    })))
    return { items: page.links.flatMap(({ link, related }) => {
      if (link.from_record_id !== recordId && link.to_record_id !== recordId)
        throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      const relatedId = link.from_record_id === recordId ? link.to_record_id : link.from_record_id
      if (related.id !== relatedId) throw new CrmRecordError(502, 'CRM_INVALID_RESPONSE')
      const object = current.objects.find(row => row.key === related.object_type)
      const relation = current.relations.find(row => row.key === link.relation_type)
      if (!object || !relation || ['activity', 'note', 'task'].includes(object.key)) return []
      return [{ linkId: link.id, recordId: related.id, objectId: object.id,
        displayName: related.display_name,
        relationship: link.from_record_id === recordId ? relation.label : relation.inverseLabel ?? relation.label }]
    }), nextCursor: page.next_cursor }
  },
})
