// Native contact metadata used by Clients menu and creation flows.
export const contactCrmSchema = (teamId, kind = 'contacts', canConfigure = true) => ({
  kind, provider: 'hubspot', teamId, authorityId: 'contact-fixture-authority', objectId: '0-1',
  objectType: 'contacts', nameField: 'firstname', authorityVersion: '1', schemaVersion: '1', canConfigure,
  fields: [
    { key: 'firstname', label: 'Name', type: 'text', required: true },
    { key: 'email', label: 'Email', type: 'email', required: false },
  ].map((field) => ({ ...field, description: '', multiple: false, readOnly: false,
    custom: false, archivable: false, hasDefault: false, options: [] })),
})
export const contactCrmCatalog = (teamId, canConfigure = true) => ({
  provider: 'hubspot', teamId, authorityId: 'contact-fixture-authority', authorityVersion: '1',
  schemaVersion: '1', canConfigure,
  objects: [{ id: '0-1', key: 'contacts', label: 'Contacts', nameField: 'firstname' }], relations: [],
  mapping: { version: 1, objects: { person: '0-1' }, relations: {}, presentations: [] },
  capabilities: Object.fromEntries(['records', 'objectDefinition', 'associationMetadata', 'associationWrite']
    .map((key) => [key, { state: 'ready' }])),
})
