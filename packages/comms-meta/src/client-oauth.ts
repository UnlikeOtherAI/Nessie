import type { MetaCallContext, MetaPage } from './client.js'
import { MetaGraphError } from './errors.js'
import { META_DIALOG_ORIGIN, META_GRAPH_ORIGIN, graphRequest } from './graph-request.js'
import { arrayOf, isRecord, stringOf } from './json.js'

/** The permissions Facebook Login asks for when no Login for Business configuration is set. */
export const META_LOGIN_PERMISSIONS = [
  'pages_show_list',
  'pages_manage_metadata',
  'pages_messaging',
  'pages_read_engagement',
  'business_management',
  'instagram_basic',
  'instagram_manage_messages',
  // Public comments (docs/plans/2026-09-28-comms/event-triggers.md §8):
  // reading a Page's comments, answering and hiding them, and the same on
  // Instagram. Messaging does not need them; a channel connected without
  // them reconnects to allow comments.
  'pages_read_user_content',
  'pages_manage_engagement',
  'instagram_manage_comments',
] as const

const PAGE_FIELDS = 'id,name,username,access_token,tasks,instagram_business_account{id,username,name}'
const MAX_PAGE_READS = 10
const GRAPH_HOST = new URL(META_GRAPH_ORIGIN).host

/** Facebook Login for Business: the dialog a person signs in through. */
export const buildAuthorizeUrl = (
  { config }: MetaCallContext,
  input: { redirectUri: string; state: string },
): string => {
  const url = new URL(`${META_DIALOG_ORIGIN}/${config.graphVersion}/dialog/oauth`)
  url.searchParams.set('client_id', config.appId)
  url.searchParams.set('redirect_uri', input.redirectUri)
  url.searchParams.set('state', input.state)
  url.searchParams.set('response_type', 'code')
  if (config.loginConfigId) url.searchParams.set('config_id', config.loginConfigId)
  else url.searchParams.set('scope', META_LOGIN_PERMISSIONS.join(','))
  return url.toString()
}

const accessTokenOf = (body: unknown): string => {
  const token = isRecord(body) ? stringOf(body.access_token) : null
  if (!token) throw new MetaGraphError({ code: 'PROVIDER_REJECTED' })
  return token
}

/**
 * Both exchanges: the code for a short-lived user token, then that for the
 * long-lived one, which is what reading the Pages needs for Page tokens that
 * do not expire. The parameters travel as a form body rather than a query, so
 * neither the app secret nor the short-lived token is ever part of a URL.
 */
export const exchangeCode = async (
  context: MetaCallContext,
  input: { code: string; redirectUri: string },
): Promise<{ userToken: string }> => {
  const { config, fetchImpl } = context
  const shortLived = accessTokenOf(await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST',
    path: '/oauth/access_token',
    form: {
      client_id: config.appId,
      client_secret: config.appSecret,
      redirect_uri: input.redirectUri,
      code: input.code,
    },
  }))
  const longLived = accessTokenOf(await graphRequest(fetchImpl, config.graphVersion, {
    method: 'POST',
    path: '/oauth/access_token',
    form: {
      grant_type: 'fb_exchange_token',
      client_id: config.appId,
      client_secret: config.appSecret,
      fb_exchange_token: shortLived,
    },
  }))
  return { userToken: longLived }
}

const pageOf = (item: unknown): MetaPage | null => {
  if (!isRecord(item)) return null
  const pageId = stringOf(item.id)
  const name = stringOf(item.name)
  const accessToken = stringOf(item.access_token)
  if (!pageId || !name || !accessToken) return null
  const linked = isRecord(item.instagram_business_account) ? item.instagram_business_account : null
  const instagramId = linked ? stringOf(linked.id) : null
  const instagramUsername = linked ? stringOf(linked.username) : null
  return {
    pageId,
    name,
    username: stringOf(item.username),
    accessToken,
    tasks: arrayOf(item.tasks).filter((task): task is string => typeof task === 'string'),
    instagram: linked && instagramId && instagramUsername
      ? { accountId: instagramId, username: instagramUsername, name: stringOf(linked.name) }
      : null,
  }
}

/**
 * The cursor of Meta's next page, only when `paging.next` points at the Graph
 * host. The URL itself is never requested: Meta puts the access token in it,
 * so the next request is rebuilt from the cursor with the token in its header.
 */
const nextCursor = (body: Record<string, unknown>): string | null => {
  const paging = isRecord(body.paging) ? body.paging : null
  const next = paging ? stringOf(paging.next) : null
  if (!paging || !next) return null
  let url: URL
  try {
    url = new URL(next)
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.host !== GRAPH_HOST) return null
  const cursors = isRecord(paging.cursors) ? paging.cursors : null
  return url.searchParams.get('after') ?? (cursors ? stringOf(cursors.after) : null)
}

/** Every Page the person manages, up to ten pages of Meta's paging. */
export const listPages = async (
  { config, fetchImpl }: MetaCallContext,
  input: { userToken: string },
): Promise<MetaPage[]> => {
  const pages: MetaPage[] = []
  let after: string | null = null
  for (let read = 0; read < MAX_PAGE_READS; read += 1) {
    const body = await graphRequest(fetchImpl, config.graphVersion, {
      method: 'GET',
      path: '/me/accounts',
      query: { fields: PAGE_FIELDS, ...(after ? { after } : {}) },
      token: input.userToken,
    })
    if (!isRecord(body)) break
    for (const item of arrayOf(body.data)) {
      const page = pageOf(item)
      if (page) pages.push(page)
    }
    after = nextCursor(body)
    if (!after) break
  }
  return pages
}

/** The permissions the person actually granted, which can be fewer than were asked for. */
export const grantedScopes = async (
  { config, fetchImpl }: MetaCallContext,
  input: { userToken: string },
): Promise<string[]> => {
  const body = await graphRequest(fetchImpl, config.graphVersion, {
    method: 'GET',
    path: '/me/permissions',
    token: input.userToken,
  })
  if (!isRecord(body)) return []
  return arrayOf(body.data).flatMap((item) => {
    if (!isRecord(item) || item.status !== 'granted') return []
    const permission = stringOf(item.permission)
    return permission ? [permission] : []
  })
}
