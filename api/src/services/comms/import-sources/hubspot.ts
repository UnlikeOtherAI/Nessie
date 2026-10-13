import { safeFetch } from '@nessie/runtime'
import type { CommsImportSourceChoice } from '@nessie/schemas'

import { CustomerImportError } from '../customer-import/errors.js'
import type { RemoteContactSource } from '../customer-import/remote.js'
import { CustomerProviderError } from '../customer-provider.js'
import { HubSpotHttpError, requestHubSpot } from '../hubspot-request.js'
import { jsonObject, scalar } from './http.js'

/**
 * A team's HubSpot contacts as an import source: every contact, or one list's
 * (docs/plans/2026-10-13-add-contacts-source-apis.md). It reads through the
 * shared HubSpot transport with the team's own connection, and writes nothing
 * to HubSpot.
 */
const API = 'https://api.hubapi.com'
const CONTACTS = '0-1'
const PAGE = 100
const LIST_LIMIT = 200
const LIST_ID = /^[A-Za-z0-9_-]{1,64}$/
/** Where a read begins, before HubSpot has handed over an `after` of its own. */
const START = 'start'

/** The standard contact properties an import brings over, with the headings a person reads. */
export const HUBSPOT_SOURCE_FIELDS = [
  { key: 'firstname', header: 'First name' },
  { key: 'lastname', header: 'Last name' },
  { key: 'email', header: 'Email' },
  { key: 'phone', header: 'Phone' },
  { key: 'mobilephone', header: 'Mobile phone' },
  { key: 'company', header: 'Company' },
  { key: 'jobtitle', header: 'Job title' },
] as const

type Connection = { accessToken: string; fetchImpl?: typeof safeFetch | undefined }

/** The shared transport's refusals, in the words an import answers with. */
const call = async (
  connection: Connection, url: URL, method?: string, body?: unknown,
): Promise<Record<string, unknown>> => {
  let answer: unknown
  try {
    answer = await requestHubSpot({
      accessToken: connection.accessToken, url, fetchImpl: connection.fetchImpl ?? safeFetch,
      ...(method ? { method } : {}), ...(body === undefined ? {} : { body }),
    })
  } catch (error) {
    if (error instanceof HubSpotHttpError && error.status === 429) {
      throw new CustomerImportError(429, 'IMPORT_REMOTE_BUSY', 'HubSpot is busy. Try again in a minute.')
    }
    if (error instanceof CustomerProviderError && error.code === 'UNAUTHORIZED') {
      throw new CustomerImportError(403, 'IMPORT_REMOTE_UNAUTHORIZED', 'The HubSpot connection no longer allows this. Reconnect it.')
    }
    if (error instanceof CustomerProviderError) {
      throw new CustomerImportError(502, 'IMPORT_REMOTE_FAILED', 'HubSpot could not be read. Try again.')
    }
    throw error
  }
  const object = jsonObject(answer)
  // The transport answers a missing thing with nothing: a list that is gone cannot be read.
  if (!object) throw new CustomerImportError(502, 'IMPORT_REMOTE_FAILED', 'HubSpot could not be read. Try again.')
  return object
}

/** The portal's contact lists, with how many people each holds. */
export const listHubSpotContactLists = async (connection: Connection): Promise<CommsImportSourceChoice[]> => {
  const body = await call(connection, new URL(`${API}/crm/v3/lists/search`), 'POST', {
    objectTypeId: CONTACTS, count: LIST_LIMIT, offset: 0, additionalProperties: ['hs_list_size'],
  })
  const lists = Array.isArray(body.lists) ? body.lists : []
  return lists.flatMap((entry): CommsImportSourceChoice[] => {
    const list = jsonObject(entry)
    const id = scalar(list?.listId)
    if (!id || !LIST_ID.test(id)) return []
    // A list HubSpot has not sized yet has no count, which is not the same as holding nobody.
    const size = scalar(jsonObject(list?.additionalProperties)?.hs_list_size)
    return [{ id, name: (scalar(list?.name) ?? id).slice(0, 300),
      count: size !== null && /^\d{1,9}$/.test(size) ? Number(size) : null }]
  })
}

const row = (properties: unknown, fields: string[]): Array<string | null> => {
  const values = jsonObject(properties) ?? {}
  return fields.map((field) => scalar(values[field]))
}
const nextAfter = (body: Record<string, unknown>): string | null =>
  scalar(jsonObject(jsonObject(body.paging)?.next)?.after)

export const createHubSpotSource = (input: Connection & { listId: string | null }): RemoteContactSource => {
  if (input.listId !== null && !LIST_ID.test(input.listId)) {
    throw new CustomerImportError(400, 'INVALID_SOURCE', 'Choose one of the portal’s lists.')
  }
  const { listId } = input
  return {
    async open() {
      const list = listId ? jsonObject((await call(input, new URL(`${API}/crm/v3/lists/${listId}`))).list) : null
      return {
        label: listId ? scalar(list?.name) : null,
        headers: HUBSPOT_SOURCE_FIELDS.map((field) => field.header),
        fields: HUBSPOT_SOURCE_FIELDS.map((field) => field.key),
        cursor: START,
      }
    },
    async page({ cursor, fields }) {
      const after = cursor === START ? null : cursor
      if (!listId) {
        const url = new URL(`${API}/crm/v3/objects/contacts`)
        url.searchParams.set('limit', String(PAGE))
        url.searchParams.set('properties', fields.join(','))
        if (after) url.searchParams.set('after', after)
        const body = await call(input, url)
        const results = Array.isArray(body.results) ? body.results : []
        return { rows: results.map((entry) => row(jsonObject(entry)?.properties, fields)), cursor: nextAfter(body) }
      }
      // A list answers ids only, so a page is its ids and then those contacts in one read.
      const members = new URL(`${API}/crm/v3/lists/${listId}/memberships`)
      members.searchParams.set('limit', String(PAGE))
      if (after) members.searchParams.set('after', after)
      const membership = await call(input, members)
      const ids = (Array.isArray(membership.results) ? membership.results : [])
        .flatMap((entry) => scalar(jsonObject(entry)?.recordId) ?? [])
      if (ids.length === 0) return { rows: [], cursor: null }
      const contacts = await call(input, new URL(`${API}/crm/v3/objects/contacts/batch/read`), 'POST', {
        properties: fields, inputs: ids.map((id) => ({ id })),
      })
      const results = Array.isArray(contacts.results) ? contacts.results : []
      return { rows: results.map((entry) => row(jsonObject(entry)?.properties, fields)), cursor: nextAfter(membership) }
    },
    async close() { /* The team's connection is its own; nothing was held for this read. */ },
  }
}
