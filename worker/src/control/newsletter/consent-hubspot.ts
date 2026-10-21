import { safeFetch } from '@nessie/runtime'

import type { ConsentAnswer, ConsentWrite } from './consent-crm.js'

/**
 * Marketing consent on HubSpot (docs/standards/newsletter-signup-forms.md): three contact
 * properties Nessie defines on first use, written with
 * the team's own HubSpot connection — the CRM authority's, the token every
 * read and write of the team's HubSpot customers already uses. The contact is
 * found by its address and made only for a signup or a contact form's
 * submission; a later act already recorded on it is left as it is, and a
 * write that asserts no consent writes none.
 */

const HUBSPOT = 'https://api.hubapi.com'
const TIMEOUT_MS = 10_000
const MAX_RESPONSE_BYTES = 262_144

export const HUBSPOT_CONSENT_PROPERTIES = {
  at: { fieldType: 'date', label: 'Nessie marketing consent date', name: 'nessie_marketing_consent_at', type: 'datetime' },
  source: { fieldType: 'text', label: 'Nessie marketing consent source', name: 'nessie_marketing_consent_source', type: 'string' },
  state: { fieldType: 'text', label: 'Nessie marketing consent', name: 'nessie_marketing_consent', type: 'string' },
} as const

/** HubSpot's own group for a contact's details, which every portal has. */
const PROPERTY_GROUP = 'contactinformation'

export type HubSpotConsentConnection = { fetchImpl?: typeof safeFetch; token: string }

/** HubSpot did not answer (`status` null) or answered with something other than what was asked. */
class HubSpotFailure extends Error {
  constructor(readonly status: number | null) {
    super(status === null ? 'HubSpot did not answer' : `HubSpot answered ${status}`)
  }
}

const readJson = async (response: Response): Promise<unknown> => {
  const reader = response.body?.getReader()
  if (!reader) return null
  const chunks: Uint8Array[] = []
  let size = 0
  for (let next = await reader.read(); !next.done; next = await reader.read()) {
    size += next.value.byteLength
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel()
      throw new HubSpotFailure(response.status)
    }
    chunks.push(next.value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw new HubSpotFailure(response.status)
  }
}

/** One HubSpot request: the answer's JSON, null for a 404 or an empty answer. */
const request = async (
  connection: HubSpotConsentConnection,
  method: string,
  path: string,
  body?: unknown,
): Promise<unknown> => {
  let response: Response
  try {
    response = await (connection.fetchImpl ?? safeFetch)(new URL(path, HUBSPOT), {
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        Authorization: `Bearer ${connection.token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      method,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }, { credentialsPresent: true, maxRedirects: 0 })
  } catch {
    throw new HubSpotFailure(null)
  }
  if (response.status === 404) return null
  if (!response.ok) throw new HubSpotFailure(response.status)
  return response.status === 204 ? null : readJson(response)
}

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}

type Contact = { consentAt: number | null; id: string }

const findContacts = async (connection: HubSpotConsentConnection, email: string): Promise<Contact[]> => {
  const found = record(await request(connection, 'POST', '/crm/v3/objects/contacts/search', {
    filterGroups: [{ filters: [{ operator: 'EQ', propertyName: 'email', value: email }] }],
    limit: 2,
    properties: ['email', HUBSPOT_CONSENT_PROPERTIES.at.name],
  }))
  const results = Array.isArray(found.results) ? found.results.map(record) : []
  return results.flatMap((contact) => {
    if (typeof contact.id !== 'string') return []
    const at = Date.parse(String(record(contact.properties)[HUBSPOT_CONSENT_PROPERTIES.at.name] ?? ''))
    return [{ consentAt: Number.isFinite(at) ? at : null, id: contact.id }]
  })
}

/** The three properties, made where a portal has not got them yet. Two workers making one at once is one property. */
const ensureConsentProperties = async (connection: HubSpotConsentConnection): Promise<void> => {
  for (const property of Object.values(HUBSPOT_CONSENT_PROPERTIES)) {
    if (await request(connection, 'GET', `/crm/v3/properties/contacts/${property.name}`) !== null) continue
    try {
      await request(connection, 'POST', '/crm/v3/properties/contacts', { ...property, groupName: PROPERTY_GROUP })
    } catch (error) {
      if (!(error instanceof HubSpotFailure && error.status === 409)) throw error
    }
  }
}

const stringValues = (values: Record<string, unknown>): Record<string, string> =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)]))

const consentValues = (write: ConsentWrite): Record<string, string> => ({
  [HUBSPOT_CONSENT_PROPERTIES.at.name]: write.at,
  [HUBSPOT_CONSENT_PROPERTIES.source.name]: write.source,
  [HUBSPOT_CONSENT_PROPERTIES.state.name]: write.state,
})

const writeOnHubSpot = async (connection: HubSpotConsentConnection, write: ConsentWrite): Promise<ConsentAnswer> => {
  const contacts = await findContacts(connection, write.email)
  if (contacts.length > 1) return { kind: 'refused', refusal: 'duplicate' }
  const [contact] = contacts
  if (!contact && !write.create) return { kind: 'written', recordId: null }
  // Found, and either the write asserts no consent or a later act is already recorded: the contact stands.
  if (contact && (write.recordOnly || (contact.consentAt !== null && contact.consentAt > Date.parse(write.at)))) {
    return { kind: 'written', recordId: contact.id }
  }
  if (!contact && write.recordOnly) {
    const made = record(await request(connection, 'POST', '/crm/v3/objects/contacts', {
      properties: stringValues(write.create ?? {}),
    }))
    return typeof made.id === 'string' ? { kind: 'written', recordId: made.id } : { kind: 'refused', refusal: 'invalid' }
  }
  await ensureConsentProperties(connection)
  if (contact) {
    const updated = await request(connection, 'PATCH', `/crm/v3/objects/contacts/${encodeURIComponent(contact.id)}`, {
      properties: consentValues(write),
    })
    // Removed between the search and the update: the next try finds the address as it now stands.
    if (updated === null) return { kind: 'unavailable', reason: 'the contact was removed meanwhile' }
    return { kind: 'written', recordId: contact.id }
  }
  const created = record(await request(connection, 'POST', '/crm/v3/objects/contacts', {
    properties: { ...stringValues(write.create ?? {}), ...consentValues(write) },
  }))
  return typeof created.id === 'string' ? { kind: 'written', recordId: created.id } : { kind: 'refused', refusal: 'invalid' }
}

export const writeHubSpotConsent = async (
  connection: HubSpotConsentConnection,
  write: ConsentWrite,
): Promise<ConsentAnswer> => {
  try {
    return await writeOnHubSpot(connection, write)
  } catch (error) {
    if (!(error instanceof HubSpotFailure)) throw error
    const { status } = error
    // A contact made by another write between the search and this create (409) is found on the next try,
    // and a portal that is busy or did not answer is asked again.
    if (status === null || status === 409 || status === 429 || status >= 500) {
      return { kind: 'unavailable', reason: error.message }
    }
    if (status === 401 || status === 403) return { kind: 'refused', refusal: 'denied' }
    return { kind: 'refused', refusal: 'invalid' }
  }
}
