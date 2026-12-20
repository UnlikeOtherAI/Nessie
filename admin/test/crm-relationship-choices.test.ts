import assert from 'node:assert/strict'
import test from 'node:test'
import type { CrmCatalog, CrmObject, CrmRelationIdentity } from '@nessie/schemas'
import { relationshipChoices, relationshipPath } from
  '../src/components/features/comms/crm-records/relationship-choices'

const schema = { objectId: 'business', fields: [] } as unknown as CrmObject
const relation = (id: string, from: string | null, to: string | null): CrmRelationIdentity => ({
  id, key: id, label: 'about', fromObjectId: from, toObjectId: to, cardinality: 'many_to_many',
})
const catalog = (relations: CrmRelationIdentity[]): CrmCatalog => ({
  relations, objects: ['business', 'notes', 'tasks'].map(id => ({ id, key: id, label: id, nameField: null })),
  mapping: null,
}) as unknown as CrmCatalog

test('same-named relationships retain different target types and exact provider identities', () => {
  const choices = relationshipChoices(catalog([relation('notes-about', 'notes', 'business'),
    relation('tasks-about', 'tasks', 'business')]), schema)
  assert.deepEqual(choices.map(choice => [choice.value, choice.targetObjectId, choice.objectLabel]),
    [['notes-about:to', 'notes', 'notes'], ['tasks-about:to', 'tasks', 'tasks']])
  assert.deepEqual(relationshipPath(choices[0]!, 'Harbour Bakery', 'Order notes'),
    { from: 'Order notes', label: 'about', to: 'Harbour Bakery' })
})

test('self relationships keep both directions; selecting one never substitutes the other', () => {
  const choices = relationshipChoices(catalog([relation('self', 'business', 'business')]), schema)
  assert.deepEqual(choices.map(choice => choice.value), ['self:from', 'self:to'])
  assert.deepEqual(relationshipPath(choices[0]!, 'Harbour Bakery', 'Harbour Holdings'),
    { from: 'Harbour Bakery', label: 'about', to: 'Harbour Holdings' })
  assert.deepEqual(relationshipPath(choices[1]!, 'Harbour Bakery', 'Harbour Holdings'),
    { from: 'Harbour Holdings', label: 'about', to: 'Harbour Bakery' })
})

test('null endpoints mean any type; absent catalog metadata retains the actual unknown endpoint', () => {
  const choices = relationshipChoices(catalog([relation('any', null, null),
    relation('unknown', 'missing', 'business'), relation('unrelated', 'notes', 'tasks')]), schema)
  assert.deepEqual(choices.map(choice => [choice.value, choice.targetObjectId, choice.objectLabel]),
    [['any:from', null, null], ['any:to', null, null], ['unknown:to', 'missing', null]])
})

test('custom duplicate labels never collapse; cardinality and field metadata remain available', () => {
  const data = catalog([relation('a', 'notes', 'business'),
    { ...relation('b', 'notes', 'business'), cardinality: 'many_to_one', inverseLabel: 'has notes' },
    relation('c', 'notes', 'business')])
  const choices = relationshipChoices(data, schema)
  assert.equal(choices.length, 3)
  assert.equal(choices[0]!.relation.cardinality, 'many_to_many')
  assert.equal(choices[1]!.relation.cardinality, 'many_to_one')
  assert.equal(choices[1]!.relation.inverseLabel, 'has notes')
})

test('role-specific surfaces keep only the catalog mapping, independent of labels', () => {
  const data = catalog([relation('a', 'notes', 'business'), relation('b', 'notes', 'business')])
  data.mapping = { version: 1, objects: {}, relations: { owned_by: ['b'] }, presentations: [] }
  assert.deepEqual(relationshipChoices(data, schema, ['owned_by']).map(choice => choice.value), ['b:to'])
})

test('identically named object types retain their object identities and report equal human metadata', () => {
  const data = catalog([relation('a', 'notes', 'business'), relation('b', 'tasks', 'business')])
  for (const object of data.objects) object.label = 'Records'
  const choices = relationshipChoices(data, schema)
  assert.deepEqual(choices.map(choice => choice.targetObjectId), ['notes', 'tasks'])
  assert.deepEqual(choices.map(choice => choice.objectLabel), ['Records', 'Records'])
})

test('business people tab includes direct person works_at links even without affiliation mapping', () => {
  const worksAt: CrmRelationIdentity = {
    id: 'rel-works-at', key: 'person_works_at', label: 'works at', inverseLabel: 'employs',
    fromObjectId: 'person', toObjectId: 'business', cardinality: 'many_to_one',
  }
  const affiliation: CrmRelationIdentity = {
    id: 'rel-affiliation', key: 'nessie_affiliation_business', label: 'business',
    fromObjectId: 'affiliation', toObjectId: 'business', cardinality: 'many_to_one',
  }
  const data = {
    relations: [affiliation, worksAt],
    objects: [
      { id: 'business', key: 'company', label: 'Businesses', nameField: 'name' },
      { id: 'person', key: 'person', label: 'People', nameField: 'name' },
      { id: 'affiliation', key: 'nessie_affiliation', label: 'Affiliations', nameField: 'name' },
    ],
    mapping: null,
  } as unknown as CrmCatalog

  const unmapped = relationshipChoices(data, schema, ['affiliation_business'], ['person'])
  assert.deepEqual(unmapped.map(choice => [choice.value, choice.targetObjectId, choice.objectLabel]), [
    ['rel-works-at:to', 'person', 'People'],
  ])

  data.mapping = {
    version: 1,
    objects: { business: 'business', person: 'person', affiliation: 'affiliation' },
    relations: { affiliation_business: ['rel-affiliation'] },
    presentations: [],
  }
  const mapped = relationshipChoices(data, schema, ['affiliation_business'], ['person'])
  assert.deepEqual(mapped.map(choice => choice.value), ['rel-works-at:to', 'rel-affiliation:to'])
})
