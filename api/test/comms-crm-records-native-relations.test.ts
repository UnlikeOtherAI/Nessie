import assert from 'node:assert/strict'
import test from 'node:test'
import { createDeepCrmAuthorityProvider } from '../src/services/comms/crm-records/deepcrm-authority.js'
import { prepareRelationWrite } from '../src/services/comms/crm-records/relation-policy.js'
import { validateCrmValues } from '../src/services/comms/crm-records/provider.js'

const ok = (structuredContent: unknown) => ({ content: [], structuredContent })
test('native employment links work without profile setup while fields, hidden links and replacements stay protected', async () => {
  let source = 'stored'
  let company: string | null = null
  let hidden = false
  let required = false
  const writes: string[] = []
  const provider = createDeepCrmAuthorityProvider({ mapping: null, protectedFields: [],
    call: async (tool, args) => {
      if (tool === 'crm_schema_get' && !args.object_type) return ok({ schema_version: 1,
        object_types: ['person', 'company'].map(slug => ({ id: `obj-${slug}`, slug,
          plural_name: slug, primary_attribute: 'name' })),
        relation_types: [{ id: 'employment', slug: 'person_works_at', forward_name: 'works at',
          inverse_name: 'employs', from_object_type: 'person', to_object_type: 'company',
          cardinality: 'many_to_one', archived_at: null }],
      })
      if (tool === 'crm_schema_get') return ok({ id: `obj-${args.object_type}`, slug: args.object_type,
        primary_attribute: 'name', archived_at: null, attributes: [
          { slug: 'name', name: 'Name', type: 'text', value_source: 'stored', archived_at: null },
          ...(args.object_type === 'person' ? [{ slug: 'company', name: 'Company', type: 'record_reference',
            value_source: source, archived_at: null, is_required: required,
            config: { objectTypes: ['company'], relationTypeSlug: 'person_works_at' } }] : []),
        ] })
      if (tool === 'crm_record_get') return ok({ record: {
        id: args.id, object_type: args.id === 'person-1' ? 'person' : 'company',
        display_name: String(args.id), version: 1,
        data: { name: args.id, ...(args.id === 'person-1' ? { company } : {}) },
        redacted_attributes: hidden && args.id === 'person-1' ? ['company'] : [],
      }, links: company ? { person_works_at: [{ related: {
        id: company, object_type: 'company', display_name: company,
      } }] } : {} })
      writes.push(tool)
      return ok({ id: 'native-link' })
    },
  })
  const save = async (operation: 'link' | 'unlink', direction: 'from' | 'to' = 'from') => {
    const prepared = await prepareRelationWrite(provider, null,
      direction === 'from' ? 'obj-person' : 'obj-company', direction === 'from' ? 'person-1' : 'company-1', {
        authorityVersion: '1', schemaVersion: '1', relationId: 'employment', direction,
        targetObjectId: direction === 'from' ? 'obj-company' : 'obj-person',
        targetRecordId: direction === 'from' ? 'company-1' : 'person-1', operation, confirmed: true,
      })
    return provider.mutateRelation({ ...prepared, operation, idempotencyKey: 'test-employment' })
  }
  const recordProvider = await provider.record('obj-person')
  const schema = await recordProvider.schema()
  const field = schema.fields.find(item => item.key === 'company')!
  assert.equal(field.readOnly, true)
  assert.equal(field.config?.nativeRelationWritable, true)
  assert.throws(() => validateCrmValues(schema, { company: null }), /CRM_FIELD_NOT_WRITABLE/)
  await save('link')
  assert.deepEqual(writes, ['crm_link'])
  company = 'company-1'
  await assert.rejects(save('link'), { code: 'CRM_RELATION_REPLACEMENT_REQUIRED' })
  await save('unlink')
  assert.deepEqual(writes, ['crm_link', 'crm_unlink'])
  required = true
  await assert.rejects(save('unlink'), { code: 'CRM_FIELD_REQUIRED' })
  required = false
  hidden = true
  await assert.rejects(save('unlink'), { code: 'CRM_FIELD_NOT_WRITABLE' })
  await assert.rejects(save('link', 'to'), { code: 'CRM_FIELD_NOT_WRITABLE' })
  hidden = false
  company = null
  source = 'relation_sync'
  await assert.rejects(save('link'), { code: 'CRM_FIELD_NOT_WRITABLE' })
  assert.deepEqual(writes, ['crm_link', 'crm_unlink'])
})
