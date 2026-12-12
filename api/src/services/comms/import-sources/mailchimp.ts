import type { CommsImportSourceChoice } from '@nessie/schemas'

import { CustomerImportError } from '../customer-import/errors.js'
import type { RemoteContactSource } from '../customer-import/remote.js'
import { jsonObject, refuseImportSource, requestImportSource, scalar, type ImportSourceFetch } from './http.js'

/**
 * Mailchimp's Marketing API, as far as an import needs it: the sign-in, the
 * account's audiences, and an audience's members a page at a time
 * (docs/plans/2026-10-13-add-contacts-source-apis.md). Nothing is written to
 * Mailchimp, and the token is never kept past the read.
 */
const LOGIN_HOST = 'login.mailchimp.com'
const MEMBERS_PER_PAGE = 500
const AUDIENCE_LIMIT = 200

/** A data centre names a host, so it is taken only in the shape Mailchimp gives one: `us6`. */
const DATA_CENTRE = /^[a-z]{2,4}\d{1,3}$/
const AUDIENCE_ID = /^[A-Za-z0-9]{1,64}$/

export const mailchimpAuthorizeUrl = (input: { clientId: string; redirectUri: string; state: string }): string => {
  const url = new URL(`https://${LOGIN_HOST}/oauth2/authorize`)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('client_id', input.clientId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('state', input.state)
  return url.toString()
}

export type MailchimpGrant = { accessToken: string; dataCenter: string; account: string | null }

/** Trades the sign-in's code for a token, then asks which data centre the account lives on. */
export const exchangeMailchimpCode = async (input: {
  clientId: string; clientSecret: string; redirectUri: string; code: string; fetchImpl?: ImportSourceFetch
}): Promise<MailchimpGrant> => {
  const token = await requestImportSource({
    url: new URL(`https://${LOGIN_HOST}/oauth2/token`), hosts: [LOGIN_HOST], method: 'POST', fetchImpl: input.fetchImpl,
    form: { grant_type: 'authorization_code', client_id: input.clientId, client_secret: input.clientSecret,
      redirect_uri: input.redirectUri, code: input.code },
  })
  const accessToken = jsonObject(token.json)?.access_token
  if (token.status !== 200 || typeof accessToken !== 'string' || !accessToken) return refuseImportSource(token.status === 200 ? 502 : token.status)
  const metadata = await requestImportSource({
    url: new URL(`https://${LOGIN_HOST}/oauth2/metadata`), hosts: [LOGIN_HOST], fetchImpl: input.fetchImpl,
    headers: { Authorization: `OAuth ${accessToken}` },
  })
  const account = jsonObject(metadata.json)
  const dataCenter = account?.dc
  if (metadata.status !== 200 || typeof dataCenter !== 'string' || !DATA_CENTRE.test(dataCenter)) {
    return refuseImportSource(metadata.status === 200 ? 502 : metadata.status)
  }
  const label = scalar(account?.accountname) ?? scalar(jsonObject(account?.login)?.email)
  return { accessToken, dataCenter, account: label?.slice(0, 200) ?? null }
}

type Account = { accessToken: string; dataCenter: string; fetchImpl?: ImportSourceFetch | undefined }

const get = async (account: Account, path: string, query: Record<string, string>): Promise<Record<string, unknown>> => {
  if (!DATA_CENTRE.test(account.dataCenter)) return refuseImportSource(502)
  const host = `${account.dataCenter}.api.mailchimp.com`
  const url = new URL(`https://${host}/3.0${path}`)
  for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
  const response = await requestImportSource({
    url, hosts: [host], fetchImpl: account.fetchImpl, headers: { Authorization: `Bearer ${account.accessToken}` },
  })
  const body = jsonObject(response.json)
  if (response.status !== 200 || !body) return refuseImportSource(response.status === 200 ? 502 : response.status)
  return body
}

/** The account's audiences, with how many people each holds. */
export const listMailchimpAudiences = async (account: Account): Promise<CommsImportSourceChoice[]> => {
  const body = await get(account, '/lists', {
    count: String(AUDIENCE_LIMIT), fields: 'lists.id,lists.name,lists.stats.member_count',
  })
  const lists = Array.isArray(body.lists) ? body.lists : []
  return lists.flatMap((entry): CommsImportSourceChoice[] => {
    const list = jsonObject(entry)
    const id = scalar(list?.id)
    if (!id || !AUDIENCE_ID.test(id)) return []
    const count = jsonObject(list?.stats)?.member_count
    return [{ id, name: (scalar(list?.name) ?? id).slice(0, 300),
      count: typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null }]
  })
}

/**
 * A merge field an audience keeps as one value: a name, a phone, a company.
 * An address is an object of parts and a staged cell holds one value, so it
 * is left with Mailchimp.
 */
const ONE_VALUE_TYPES = new Set(['text', 'number', 'phone', 'url', 'date', 'birthday', 'zip', 'radio', 'dropdown'])
const EMAIL_FIELD = 'email_address'

/** People who can no longer be written to are not brought over as contacts. */
const LEFT_BEHIND = new Set(['cleaned', 'archived'])

export const createMailchimpSource = (input: Account & {
  audienceId: string; close: () => Promise<void>
}): RemoteContactSource => {
  if (!AUDIENCE_ID.test(input.audienceId)) {
    throw new CustomerImportError(400, 'INVALID_SOURCE', 'Choose one of the account’s audiences.')
  }
  const audience = `/lists/${input.audienceId}`
  return {
    async open() {
      const [list, fields] = await Promise.all([
        get(input, audience, { fields: 'name,stats.member_count' }),
        get(input, `${audience}/merge-fields`, {
          count: '100', fields: 'merge_fields.tag,merge_fields.name,merge_fields.type',
        }),
      ])
      // The audience's own names for its fields are what the person recognises, so they are the headings.
      const merge = (Array.isArray(fields.merge_fields) ? fields.merge_fields : []).flatMap((entry) => {
        const field = jsonObject(entry)
        const tag = scalar(field?.tag)
        return tag && ONE_VALUE_TYPES.has(String(field?.type)) ? [{ tag, name: scalar(field?.name) ?? tag }] : []
      })
      const members = jsonObject(list.stats)?.member_count
      return {
        label: scalar(list.name),
        headers: ['Email', ...merge.map((field) => field.name)],
        fields: [EMAIL_FIELD, ...merge.map((field) => field.tag)],
        cursor: typeof members === 'number' && members === 0 ? null : '0',
      }
    },
    async page({ cursor, fields }) {
      const offset = Number(cursor)
      if (!Number.isInteger(offset) || offset < 0) return refuseImportSource(502)
      const body = await get(input, `${audience}/members`, {
        count: String(MEMBERS_PER_PAGE), offset: String(offset),
        fields: 'members.email_address,members.status,members.merge_fields,total_items',
      })
      const members = Array.isArray(body.members) ? body.members : []
      const rows = members.flatMap((entry) => {
        const member = jsonObject(entry)
        if (!member || LEFT_BEHIND.has(String(member.status))) return []
        const merge = jsonObject(member.merge_fields) ?? {}
        return [fields.map((field) => scalar(field === EMAIL_FIELD ? member.email_address : merge[field]))]
      })
      const total = typeof body.total_items === 'number' ? body.total_items : 0
      const next = offset + members.length
      return { rows, cursor: members.length > 0 && next < total ? String(next) : null }
    },
    close: input.close,
  }
}
