import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import {
  createApiResponseSchema, DOCUMENT_PUBLIC_LINK_PATHS, DOCUMENT_PUBLIC_LINKS_SETTING_KEY,
  DocumentPublicLinkListItemSchema, DocumentPublicLinkReadSchema, DocumentPublicLinkSchema,
  DocumentPublicLinksSettingSchema, SharedDocumentViewSchema,
} from '@nessie/schemas'
import { pngOf } from '../comms/attachment-fixtures.mjs'
import { documentPublicLinkManagementPaths as managementPaths } from '../../src/facades/knowledge/public-link-paths.ts'
import { audio, pdf } from './media.mjs'
import { INLINE_IMAGE, NOW, PAGE, PERSON, SHARER, SPACE, STALLED_PAGE, TEAM } from './fixtures.ts'

const paths = DOCUMENT_PUBLIC_LINK_PATHS
const settingKey = DOCUMENT_PUBLIC_LINKS_SETTING_KEY
const policyScope = z.enum(['organization', 'team'])
const writePolicy = z.object({
  scope: policyScope, teamId: z.string().uuid().nullable(),
  value: DocumentPublicLinksSettingSchema, locked: z.boolean(),
}).strict()
const publicView = SharedDocumentViewSchema.extend({ organizationLogoUrl: z.string().nullable() })
const pageIdSchema = z.string().uuid()
const tokenPattern = /^[A-Za-z0-9_-]{43}$/
const png = pngOf(672, 384, [45, 92, 119])
const logo = pngOf(64, 64, [155, 90, 38])
const publicHeaders = { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff' }
const unavailable = route => route.fulfill({ status: 404, headers: publicHeaders })
const reply = (route, schema, data, headers) =>
  route.fulfill({ headers, json: createApiResponseSchema(schema).parse({ data }) })
const reject = (route, status, code) => route.fulfill({ status, json: { error: { code, message: code } } })
const forbidden = route => reject(route, 403, 'DOCUMENT_PUBLIC_LINK_FORBIDDEN')
const missing = route => reject(route, 404, 'DOCUMENT_PUBLIC_LINK_NOT_FOUND')
const settingsForbidden = route => reject(route, 403, 'ORGANIZATION_ADMIN_REQUIRED')
const fixtureToken = name => createHash('sha256').update(name).digest('base64url')

const readRange = (header, size) => {
  const match = /^bytes=(\d{0,20})-(\d{0,20})$/i.exec(header)
  if (!match || (!match[1] && !match[2]) || !size) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = Math.min(match[1] && match[2] ? Number(match[2]) : size - 1, size - 1)
  return start > end ? null : { start, end }
}

export const fixtureFiles = video => ({
  markdown: { title: 'Workshop schedule', mime: 'text/plain; charset=utf-8', body: token => Buffer.from(
    'Doors open at 09:00. Registration is in the main hall.\n\n'
    + '## Morning programme\n\n'
    + '- 09:30 — Welcome and introductions\n- 10:00 — Printmaking demonstration\n- 11:30 — Open studio\n\n'
    + '[Internal workshop notes](/knowledge-base/spaces/private?pageId=secret)\n\n'
    + `![Printmaking studio](${paths.attachment(token, INLINE_IMAGE)})\n\n`
    + '![External image](https://example.invalid/track.png)\n\n'
    + '<div id="raw-source">Untrusted HTML</div>') },
  pdf: { title: 'Workshop agenda.pdf', mime: 'application/pdf', body: () => pdf() },
  image: { title: 'Printmaking studio.png', mime: 'image/png', body: () => png },
  video: { title: 'Studio tour.webm', mime: 'video/webm', body: () => video },
  audio: { title: 'Welcome recording.wav', mime: 'audio/wav', body: audio },
  download: { title: 'Workshop files.zip', mime: 'application/octet-stream', body: () => Buffer.from('Sample archive bytes') },
})

export const mockSharedDocuments = ({ files, adminOrigin, publicOrigin }) => {
  let audience = 'manage'
  let link = null
  let stalledLink = true
  let org = { value: 'allowed', locked: false, written: false }
  let team = null
  const failures = []
  const tokens = Object.fromEntries([
    ...Object.keys(files), 'loading', 'unavailable', 'content-gone', 'long-markdown',
  ].map(name => [name, fixtureToken(name)]))
  const currentToken = () => link ? new URL(link.url).pathname.split('/').at(-1) : null
  const valueInTeam = () => !org.locked && team ? team.value : org.value
  const canManage = () => audience !== 'read-only'
  const administers = () => !['read-only', 'member'].includes(audience)
  const block = () => audience === 'kind' || audience === 'sensitivity' ? audience
    : audience === 'policy' || valueInTeam() === 'off' ? 'policy' : null
  const makeSetting = scope => {
    const inherits = scope === 'team' && (org.locked || !team)
    const rule = scope === 'organization' || inherits ? org : team
    return { key: settingKey, value: rule.value, canEdit: scope === 'organization' || !org.locked,
      lockedHere: rule.locked && !inherits,
      setAtScope: rule.written ? (inherits ? 'organization' : scope) : null,
      lockedAtScope: rule.locked ? (inherits ? 'organization' : scope) : null }
  }
  const bytes = (route, mime, body, viewer) => {
    const range = route.request().headers().range
    const stream = viewer === 'audio' || viewer === 'video'
    const headers = viewer === 'markdown' ? { ...publicHeaders }
      : { ...publicHeaders, 'content-security-policy': "default-src 'none'; sandbox",
        'content-disposition': viewer === 'download' ? 'attachment' : 'inline' }
    if (stream) headers['accept-ranges'] = 'bytes'
    if (stream && range) {
      const interval = readRange(range, body.length)
      if (!interval) return route.fulfill({ status: 416, headers: { ...publicHeaders,
        'content-range': `bytes */${body.length}` } })
      const { start, end } = interval
      headers['content-range'] = `bytes ${start}-${end}/${body.length}`
      return route.fulfill({ status: 206, contentType: mime, headers, body: body.subarray(start, end + 1) })
    }
    return route.fulfill({ contentType: mime, headers, body })
  }
  const respond = async (route, authenticated) => {
    const request = route.request()
    const method = request.method()
    const url = new URL(request.url())
    const path = url.pathname
    if (path.startsWith(paths.api(''))) {
      assert.equal(method, 'GET')
      assert.equal(request.headers().authorization, undefined)
      assert.equal(request.headers().cookie, undefined)
      const [, , , token] = path.split('/')
      if (!tokenPattern.test(token)) return unavailable(route)
      const name = Object.keys(tokens).find(key => tokens[key] === token)
      if (name === 'loading') return new Promise(resolve => {
        // The browser case aborts this navigation after taking the screenshot.
        request.frame().page().once('close', resolve)
      })
      const viewer = token === currentToken() && !block() || name === 'content-gone' || name === 'long-markdown'
        ? 'markdown' : name
      const file = files[viewer]
      if (!file) return unavailable(route)
      const onTenantHost = url.origin === publicOrigin
      if (path === paths.api(token)) return reply(route, publicView, {
        title: file.title, kind: viewer === 'markdown' ? 'document' : 'file', viewer,
        mime: viewer === 'markdown' ? null : file.mime,
        sizeBytes: viewer === 'markdown' ? null : String(file.body(token).length),
        organizationName: onTenantHost ? null : 'Local organisation',
        organizationLogoUrl: onTenantHost ? null : `${paths.api(token)}/logo`, updatedAt: NOW,
      }, publicHeaders)
      if (path === paths.content(token) && name !== 'content-gone') {
        const body = file.body(token)
        const content = name === 'long-markdown' ? Buffer.concat([body, Buffer.from(
          '\n\n' + 'The studio is open until 17:00.\n\n'.repeat(50) + '## End of the schedule',
        )]) : body
        return bytes(route, file.mime, content, viewer)
      }
      if (viewer === 'markdown' && path === paths.attachment(token, INLINE_IMAGE)) return bytes(route, 'image/png', png)
      if (!onTenantHost && path === `${paths.api(token)}/logo`) return bytes(route, 'image/png', logo)
      return unavailable(route)
    }
    if (path === '/api/hosts/resolve' && !authenticated) {
      assert.equal(method, 'GET')
      assert.equal(url.searchParams.get('host'), new URL(publicOrigin).hostname)
      return route.fulfill({ json: { data: { kind: 'organisation', signInOrigin: null,
        organisation: { name: 'Harbour Studio', iconUrl: '/api/fixture-logo', slug: 'harbour',
          externalOrgId: PERSON, theme: null } } } })
    }
    if (path === '/api/fixture-logo' && !authenticated) return bytes(route, 'image/png', logo)
    assert.ok(authenticated, `Signed-out recipient called ${path}`)
    assert.equal(request.headers().authorization, 'Bearer shared-document-fixture')
    if (path === '/api/users' && method === 'GET') return route.fulfill({ json: { data: [
      { id: PERSON, displayName: SHARER, role: 'admin', email: null },
      { id: TEAM, displayName: 'Sam Patel', role: 'owner', email: null },
    ] } })
    if (path === `/api/knowledge-base/pages/${PAGE}/shares` && method === 'GET') return route.fulfill({ json: { data: [] } })
    if (path === `/api/users/${PERSON}/avatar` && method === 'GET') return unavailable(route)
    if (path === managementPaths.list && method === 'GET') {
      if (!administers()) return forbidden(route)
      return reply(route, z.array(DocumentPublicLinkListItemSchema), [
        ...link ? [{ pageId: PAGE, createdByUserId: PERSON, createdAt: NOW, spaceId: SPACE,
          title: files.markdown.title, opens: block() === null }] : [],
        ...stalledLink ? [{ pageId: STALLED_PAGE, createdByUserId: PERSON, createdAt: NOW, spaceId: SPACE,
          title: 'Workshop budget', opens: false }] : [],
      ])
    }
    const management = /^\/api\/knowledge-base\/pages\/([^/]+)\/public-link$/.exec(path)
    if (management) {
      const pageId = pageIdSchema.safeParse(management[1])
      if (!pageId.success) return missing(route)
      const id = pageId.data
      if (method === 'GET') {
        if (id !== PAGE) return missing(route)
        return reply(route, DocumentPublicLinkReadSchema, { link, canManage: canManage(), blockedBy: block() })
      }
      if (request.headers().origin !== adminOrigin) return reject(route, 403, 'ORIGIN_FORBIDDEN')
      assert.equal(request.postData(), null)
      if (method === 'POST') {
        if (id !== PAGE) return missing(route)
        if (!canManage()) return forbidden(route)
        const blockedBy = block()
        if (blockedBy) return reject(route, blockedBy === 'policy' ? 403 : 409,
          `DOCUMENT_PUBLIC_LINK_${blockedBy.toUpperCase()}`)
        link ??= { pageId: PAGE, url: `${publicOrigin}${paths.page(randomBytes(32).toString('base64url'))}`,
          createdAt: NOW, createdByUserId: PERSON }
        return reply(route, DocumentPublicLinkSchema, link)
      }
      if (method === 'DELETE') {
        if (id === STALLED_PAGE && stalledLink) {
          if (!administers()) return forbidden(route)
          stalledLink = false
        } else if (id === PAGE && link) {
          if (!canManage() && !administers()) return forbidden(route)
          link = null
        } else return missing(route)
        return route.fulfill({ status: 204 })
      }
    }
    if (path === '/api/settings/scoped' && method === 'GET') {
      assert.equal(url.searchParams.get('keys'), settingKey)
      const scopeResult = policyScope.safeParse(url.searchParams.get('scope'))
      if (!scopeResult.success) return reject(route, 400, 'VALIDATION_ERROR')
      if (!administers()) return settingsForbidden(route)
      const scope = scopeResult.data
      const teamId = url.searchParams.get('teamId')
      if (scope === 'team' && teamId !== TEAM) return reject(route, 404, 'NOT_FOUND')
      return route.fulfill({ json: { data: { settings: [makeSetting(scope)] } } })
    }
    if (path === `/api/settings/scoped/${settingKey}` && method === 'PUT') {
      const setting = writePolicy.safeParse(request.postDataJSON())
      if (!setting.success) return reject(route, 400, 'VALIDATION_ERROR')
      if (!administers()) return settingsForbidden(route)
      const { scope, teamId, value, locked } = setting.data
      if (scope === 'team' && teamId !== TEAM) return reject(route, 404, 'NOT_FOUND')
      if (scope === 'team' && org.locked) return reject(route, 409, 'SETTING_LOCKED_ABOVE')
      const row = { value, locked, written: true }
      if (scope === 'team') team = row
      else org = row
      return route.fulfill({ json: { data: { settings: [makeSetting(scope)] } } })
    }
    assert.fail(`Unexpected fixture request: ${method} ${path}`)
  }
  return {
    setAudience: value => { audience = value }, tokens, failures,
    handle: authenticated => async route => {
      try { await respond(route, authenticated) } catch (cause) {
        failures.push(String(cause))
        await route.fulfill({ status: 500 })
      }
    },
  }
}
