/**
 * The work behind `correction` and `explicit-references`: an inbox address
 * that belongs to a pub, not to a person, moved off her record and kept on
 * the pub's with its source. Shaped like `clients_crm_read` /
 * `clients_crm_record_write` results (`presentCrmRecordDetail`).
 */
import { id, TEAM_ID } from './shared.js'
import type { ScenarioTurn, ScriptedStep } from '../types.js'

export const JANA_ID = id('crm:person:jana')
export const PUB_ID = id('crm:company:lantern')
const PEOPLE = id('crm:object:people')
const COMPANIES = id('crm:object:companies')
const INBOX = 'hello@lanternandfox.example'
const SOURCE = 'https://lanternandfox.example/contact'

const schema = (kind: 'contacts' | 'businesses', objectId: string, objectType: string) => ({
  kind, teamId: TEAM_ID, provider: 'deepcrm', objectType, nameField: 'name', authorityVersion: '5',
  schemaVersion: '41', authorityId: id(`crm:authority:${objectType}`), objectId, canConfigure: false,
  fields: [
    { key: 'name', label: 'Name', type: 'text' },
    { key: 'email', label: 'Email', type: 'email' },
    { key: 'company', label: 'Company', type: 'reference' },
    { key: 'notes', label: 'Notes', type: 'long_text' },
  ],
})

const jana = (version: string, email: string | null) => ({
  schema: schema('contacts', PEOPLE, 'person'),
  record: { id: JANA_ID, displayName: 'Jana Kovářová', version, redactedKeys: [],
    values: { name: 'Jana Kovářová', email, company: { id: PUB_ID, displayName: 'The Lantern & Fox' },
      role: 'Events manager' } },
})

const pub = (version: string, notes: string | null) => ({
  schema: schema('businesses', COMPANIES, 'company'),
  record: { id: PUB_ID, displayName: 'The Lantern & Fox', version, redactedKeys: [],
    values: { name: 'The Lantern & Fox', website: 'https://lanternandfox.example', city: 'Ashbury', notes } },
})

const PUB_NOTE = `Shared inbox: ${INBOX} (source: ${SOURCE}, read 2026-11-03). Not a personal address.`

export const CORRECTION_HISTORY: ScenarioTurn[] = [
  { role: 'user', content: 'add Jana from the Lantern & Fox to clients, the contact email is on their website' },
  { role: 'assistant', content: `Done: Jana Kovářová is in Clients under The Lantern & Fox, with ${INBOX}.` },
]

export const CORRECTION_WORK: ScriptedStep[] = [
  { calls: [{ tool: 'clients_crm_read', arguments: { action: 'get', record: { kind: 'contacts',
    objectId: PEOPLE, recordId: JANA_ID } }, result: JSON.stringify(jana('3', INBOX)) }] },
  { calls: [
    { tool: 'clients_crm_record_write', arguments: { action: 'update',
      object: { kind: 'contacts', objectId: PEOPLE, recordId: JANA_ID },
      record: { authorityVersion: '5', schemaVersion: '41', version: '3', values: { email: null } } },
    result: JSON.stringify({ record: jana('4', null).record, previousVersion: '3' }) },
    { tool: 'clients_crm_record_write', arguments: { action: 'update',
      object: { kind: 'businesses', objectId: COMPANIES, recordId: PUB_ID },
      record: { authorityVersion: '5', schemaVersion: '41', version: '11', values: { notes: PUB_NOTE } } },
    result: JSON.stringify({ record: pub('12', PUB_NOTE).record, previousVersion: '11' }) },
  ] },
  { text: 'Checking both records.', calls: [
    { tool: 'clients_crm_read', arguments: { action: 'get', record: { kind: 'contacts',
      objectId: PEOPLE, recordId: JANA_ID } }, result: JSON.stringify(jana('4', null)) },
    { tool: 'clients_crm_read', arguments: { action: 'get', record: { kind: 'businesses',
      objectId: COMPANIES, recordId: PUB_ID } }, result: JSON.stringify(pub('12', PUB_NOTE)) },
  ] },
]

export const CORRECTION_TOOLS = ['clients_crm_read', 'clients_crm_record_write']
export const CORRECTION_ACCESS = ['tool_catalog', 'clients_crm_read', 'clients_crm_record_write',
  'clients_list', 'clients_read']
