import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import {
  createApiResponseSchema, DOCUMENT_PUBLIC_LINK_PATHS, DOCUMENT_PUBLIC_LINKS_SETTING_KEY,
  DOCUMENT_PUBLIC_LINK_MANAGEMENT_PATHS as managementPaths,
  DocumentPublicLinkListItemSchema, DocumentPublicLinkReadSchema, DocumentPublicLinkSchema,
  DownloadPolicySchema, DocumentPublicLinksSettingSchema, KnowledgeItemInfoSchema, KnowledgePageSummarySchema,
  CreateKnowledgePageShareBodySchema, KnowledgePageShareRecordSchema, UpdateKnowledgePageShareBodySchema,
  OrganizationThemeSchema, SharedDocumentViewSchema,
} from '@nessie/schemas'
import { pngOf } from '../comms/attachment-fixtures.mjs'
import { audio, pdf } from './media.mjs'
import {
  API_ORIGIN, BROKEN_IMAGE, GRANT, GRANTEE, INLINE_IMAGE, NOW, ORGANIZATION, OWNER_PAGE, PAGE, PERSON, SHARER, SPACE,
  STALLED_PAGE, TEAM, TEAM_NAME, TITLE, teamAccess,
} from './fixtures.ts'

const paths = DOCUMENT_PUBLIC_LINK_PATHS
const settingKey = DOCUMENT_PUBLIC_LINKS_SETTING_KEY
const policyScope = z.enum(['organization', 'team'])
const writePolicy = z.object({
  scope: policyScope, teamId: z.string().uuid().nullable(),
  value: DocumentPublicLinksSettingSchema, locked: z.boolean(),
}).strict()
const pageIdSchema = z.string().uuid()
const tokenPattern = /^(?:d_)?[A-Za-z0-9_-]{43}$/
const png = pngOf(672, 384, [45, 92, 119])
const logo = pngOf(64, 64, [155, 90, 38])
const publicHeaders = route => ({ 'cache-control': 'no-store', 'referrer-policy': 'no-referrer',
  'x-robots-tag': 'noindex', 'x-content-type-options': 'nosniff',
  'access-control-allow-origin': route.request().headers().origin ?? '*',
  'access-control-allow-credentials': 'true', vary: 'Origin' })
const unavailable = route => route.fulfill({ status: 404, headers: publicHeaders(route) })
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
  download: { title: 'Workshop files.zip', mime: 'application/octet-stream', body: () => Buffer.alloc(20 * 1024, 65) },
})

export const originalDownloadName = 'workshop-archive.zip'
const temporaryView = { 'view-drop': 'failed', 'view-429': 429, 'view-503': 503 }
const localTokens = ['shared-address-logo', 'shared-address-text']

export const mockSharedDocuments = ({ files, adminOrigin, publicOrigin }) => {
  let audience = 'manage'
  let link = null
  let stalledLink = true
  let ownerLink = true
  let org = { value: 'allowed', locked: false, written: false }
  let team = null
  const failures = []
  const temporarilyFailing = new Set([...Object.keys(temporaryView), 'content-503'])
  const viewHosts = []
  let managementReads = 0
  let directShare = null
  const tokens = Object.fromEntries([
    ...Object.keys(files), ...localTokens, ...Object.keys(temporaryView), 'loading', 'unavailable', 'content-gone',
    'content-503', 'long-markdown', 'broken-picture', 'pdf-page-error',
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
    const headers = viewer === 'markdown' ? publicHeaders(route)
      : { ...publicHeaders(route), 'content-security-policy': "default-src 'none'; sandbox",
        'content-disposition': viewer === 'download' ? `attachment; filename="${originalDownloadName}"` : 'inline' }
    if (stream) headers['accept-ranges'] = 'bytes'
    if (stream && range) {
      const interval = readRange(range, body.length)
      if (!interval) return route.fulfill({ status: 416, headers: { ...publicHeaders(route),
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
    if (method === 'OPTIONS' && url.origin === API_ORIGIN && !authenticated) {
      return route.fulfill({ status: 204, headers: { ...publicHeaders(route), 'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? 'range' } })
    }
    if (path.startsWith(paths.api(''))) {
      assert.ok(method === 'GET' || method === 'POST')
      assert.equal(request.headers().authorization, undefined)
      assert.equal(request.headers().cookie, undefined)
      const [, , , token] = path.split('/')
      if (!tokenPattern.test(token)) return unavailable(route)
      if (token === currentToken() && link?.download && !block()) {
        const policy = link.download
        if (!policy.available) return unavailable(route)
        if (path === paths.api(token) && url.searchParams.get('host') === new URL(publicOrigin).host) {
          return reply(route, SharedDocumentViewSchema, { title: policy.mode === 'email' ? '' : TITLE,
            kind: 'file', viewer: 'download', mime: null, sizeBytes: null, organizationName: ORGANIZATION,
            updatedAt: NOW, downloadAccess: policy.mode === 'email' ? 'email' : 'public' }, publicHeaders(route))
        }
        if (method === 'POST' && path === paths.code(token)) return route.fulfill({ status: 204, headers: publicHeaders(route) })
        if (method === 'POST' && path === paths.download(token)) {
          if (policy.mode === 'email' && request.postDataJSON().code !== 'fixture-code') {
            return route.fulfill({ status: 403, headers: publicHeaders(route) })
          }
          if (policy.remaining !== null && --policy.remaining === 0) policy.available = false
          return route.fulfill({ headers: publicHeaders(route), contentType: 'application/octet-stream', body: 'Workshop notes' })
        }
        return unavailable(route)
      }
      const name = Object.keys(tokens).find(key => tokens[key] === token)
      const viewRequest = path === paths.api(token)
      const onSharedAddress = localTokens.includes(name)
      if (viewRequest) {
        const [host, duplicate] = url.searchParams.getAll('host')
        viewHosts.push(host)
        if (duplicate !== undefined || host !== new URL(onSharedAddress ? adminOrigin : publicOrigin).host) {
          return unavailable(route)
        }
      }
      if (viewRequest && name === 'loading') return new Promise(resolve => {
        // The browser case aborts this navigation after taking the screenshot.
        request.frame().page().once('close', resolve)
      })
      if (viewRequest && Object.hasOwn(temporaryView, name) && temporarilyFailing.has(name)) {
        const status = temporaryView[name]
        return status === 'failed' ? route.abort('failed') : route.fulfill({ status, headers: publicHeaders(route) })
      }
      const viewer = name === 'pdf-page-error' ? 'pdf' : token === currentToken() && !block()
        || ['content-gone', 'content-503', 'long-markdown', 'broken-picture', ...localTokens].includes(name)
        || Object.hasOwn(temporaryView, name) ? 'markdown' : name
      const file = files[viewer]
      if (!file) return unavailable(route)
      if (viewRequest) return reply(route, SharedDocumentViewSchema, {
        title: file.title, kind: viewer === 'markdown' ? 'document' : 'file', viewer,
        mime: viewer === 'markdown' ? null : file.mime,
        sizeBytes: viewer === 'markdown' ? null : String(file.body(token).length),
        organizationName: onSharedAddress ? 'Local organisation' : null,
        organizationLogoUrl: name === 'shared-address-logo' ? paths.logo(token) : null, updatedAt: NOW,
      }, publicHeaders(route))
      if (path === paths.content(token) && name !== 'content-gone') {
        if (name === 'content-503' && temporarilyFailing.has(name)) {
          return route.fulfill({ status: 503, headers: publicHeaders(route) })
        }
        const body = name === 'pdf-page-error' ? pdf(true) : file.body(token)
        const extra = name === 'long-markdown' ? '\n\n' + 'The studio is open until 17:00.\n\n'.repeat(50) + '## End of the schedule'
          : name === 'broken-picture' ? `\n\n![Entrance plan](${paths.attachment(token, BROKEN_IMAGE)})` : ''
        const content = extra ? Buffer.concat([body, Buffer.from(extra)]) : body
        return bytes(route, file.mime, content, viewer)
      }
      if (viewer === 'markdown' && path === paths.attachment(token, INLINE_IMAGE)) return bytes(route, 'image/png', png)
      if (name === 'shared-address-logo' && path === paths.logo(token)) return bytes(route, 'image/png', logo)
      return unavailable(route)
    }
    if (path === '/api/hosts/resolve' && !authenticated) {
      assert.equal(method, 'GET')
      const host = url.searchParams.get('host')
      assert.ok(host === new URL(publicOrigin).hostname || host === 'victim.localhost')
      const victim = host === 'victim.localhost'
      const theme = OrganizationThemeSchema.parse({ accent: '#326752', appearance: 'light',
        surface: '#f8faf7', sidebar: null })
      return route.fulfill({ headers: publicHeaders(route), json: { data: { kind: 'organisation', signInOrigin: null,
        organisation: { name: victim ? 'Victim Studio' : ORGANIZATION, iconUrl: '/api/fixture-logo',
          slug: victim ? 'victim' : 'harbour', externalOrgId: PERSON, theme } } } })
    }
    if (path === '/api/fixture-logo' && !authenticated) return bytes(route, 'image/png', logo)
    assert.ok(authenticated, `Signed-out recipient called ${path}`)
    assert.equal(request.headers().authorization, 'Bearer shared-document-fixture')
    if (path === '/api/v1/identity/organizations/current' && method === 'GET') return route.fulfill({ json: { data: {
      id: PERSON, name: ORGANIZATION, role: administers() ? 'admin' : 'member', logoAttachmentId: null,
      stripImageMetadata: false, nameManagedExternally: false,
      administration: { status: administers() ? 'allowed' : 'forbidden' }, theme: null,
    } } })
    const kind = audience === 'kind' ? 'spreadsheet' : 'document'
    if (path === `/api/v1/knowledge/pages/${PAGE}` && method === 'GET') return reply(route, KnowledgePageSummarySchema, {
      id: PAGE, spaceId: SPACE, title: TITLE, kind, summary: null, metadata: null, parentPageId: null,
      position: 0, status: 'published', labels: [], latestVersion: null, publishedVersion: null, publishedVersionId: null,
      childPageIds: [], revision: 0, organizationId: PERSON, projectId: SPACE, teamId: TEAM, taskId: null,
      visibility: teamAccess.visibility, sensitivityTier: 'normal', createdBy: PERSON, deletedAt: null, createdAt: NOW, updatedAt: NOW,
      sourceRef: 'kb://fixture', visibilityReason: 'Team', policyChainTrace: [], sharedByLink: link !== null,
    })
    if (path === `/api/v1/knowledge/pages/${PAGE}/info` && method === 'GET') return reply(route, KnowledgeItemInfoSchema, {
      id: PAGE, kind, target: 'page', title: TITLE, mime: null, sizeBytes: '50', storageBytes: '50', retainedVersions: 0,
      counts: { folders: 0, documents: 1, files: 0, spreadsheets: 0 }, truncated: false,
      indexing: { indexed: 0, pending: 0, notIndexed: 0 }, createdBy: PERSON, createdAt: NOW, updatedAt: NOW,
      ownIndexing: { state: 'not_indexed', reason: 'empty' }, canRetryIndexing: false,
      home: { spaceId: SPACE, spaceName: TEAM_NAME, rootKind: 'shared', projectId: null, projectName: null,
        ownerAgentId: null, parentPath: [] }, access: teamAccess, taskId: null,
    })
    if (path === '/api/v1/identity/users' && method === 'GET') return route.fulfill({ json: { data: [
      { id: PERSON, displayName: SHARER, role: 'admin', email: null },
      { id: GRANTEE, displayName: 'Sam Patel', role: 'owner', email: null },
    ] } })
    const sharesPath = `/api/v1/knowledge/pages/${PAGE}/shares`
    if (path === sharesPath && method === 'GET') {
      return reply(route, KnowledgePageShareRecordSchema.array(), directShare ? [directShare] : [])
    }
    if (path === sharesPath && method === 'POST') {
      const grant = CreateKnowledgePageShareBodySchema.parse(request.postDataJSON())
      assert.equal(grant.granteeUserId, GRANTEE)
      directShare = { id: GRANT, pageId: PAGE, grantedByUserId: PERSON, granteeUserId: grant.granteeUserId,
        access: grant.access ?? 'view', createdAt: NOW, updatedAt: NOW }
      return reply(route, KnowledgePageShareRecordSchema, directShare)
    }
    if (path === `${sharesPath}/${GRANTEE}` && directShare) {
      if (method === 'PATCH') {
        directShare.access = UpdateKnowledgePageShareBodySchema.parse(request.postDataJSON()).access
        return reply(route, KnowledgePageShareRecordSchema, directShare)
      }
      if (method === 'DELETE') {
        directShare = null
        return route.fulfill({ status: 204 })
      }
    }
    if ([PERSON, GRANTEE].some(id => path === `/api/v1/identity/users/${id}/avatar`) && method === 'GET') return unavailable(route)
    if (path === managementPaths.list && method === 'GET') {
      if (!administers()) return forbidden(route)
      return reply(route, z.array(DocumentPublicLinkListItemSchema), [
        ...link ? [{ pageId: PAGE, createdByUserId: PERSON, createdAt: NOW, spaceId: SPACE,
          title: files.markdown.title, opens: block() === null,
          notOpening: block() === 'kind' ? 'sensitivity' : block() }] : [],
        ...stalledLink ? [{ pageId: STALLED_PAGE, createdByUserId: PERSON, createdAt: NOW, spaceId: SPACE,
          title: 'Workshop budget', opens: false, notOpening: 'sensitivity' }] : [],
        ...ownerLink ? [{ pageId: OWNER_PAGE, createdByUserId: PERSON, createdAt: NOW, spaceId: SPACE,
          title: 'Studio plans', opens: false, notOpening: 'owner' }] : [],
      ])
    }
    if (method === 'POST' && path === managementPaths.email(PAGE)) {
      assert.equal(request.postDataJSON().createdAt, link.createdAt)
      return route.fulfill({ status: 204 })
    }
    const management = /^\/api\/v1\/knowledge\/pages\/([^/]+)\/public-link$/.exec(path)
    if (management) {
      const pageId = pageIdSchema.safeParse(management[1])
      if (!pageId.success) return missing(route)
      const id = pageId.data
      if (method === 'GET') {
        if (id !== PAGE) return missing(route)
        managementReads += 1
        return reply(route, DocumentPublicLinkReadSchema, { link, canManage: canManage(), blockedBy: block() })
      }
      if (request.headers().origin !== adminOrigin) return reject(route, 403, 'ORIGIN_FORBIDDEN')
      const policy = request.postData() ? DownloadPolicySchema.parse(request.postDataJSON()) : null
      if (method === 'POST') {
        if (id !== PAGE) return missing(route)
        if (!canManage()) return forbidden(route)
        const blockedBy = block()
        if (blockedBy) return reject(route, blockedBy === 'policy' ? 403 : 409,
          `DOCUMENT_PUBLIC_LINK_${blockedBy.toUpperCase()}`)
        link ??= { pageId: PAGE, url: `${publicOrigin}${paths.page((policy ? 'd_' : '') + randomBytes(32).toString('base64url'))}`,
          ...(policy ? { download: { mode: policy.mode, remaining: policy.limit ?? null,
            expiresAt: policy.expiresAt ?? null,
            email: policy.email, available: true } } : {}), createdAt: NOW, createdByUserId: PERSON }
        return reply(route, DocumentPublicLinkSchema, link)
      }
      if (method === 'DELETE') {
        if (id === STALLED_PAGE && stalledLink) {
          if (!administers()) return forbidden(route)
          stalledLink = false
        } else if (id === OWNER_PAGE && ownerLink) {
          if (!administers()) return forbidden(route)
          ownerLink = false
        } else if (id === PAGE && link) {
          if (!canManage() && !administers()) return forbidden(route)
          link = null
        } else return missing(route)
        return route.fulfill({ status: 204 })
      }
    }
    if (path === '/api/v1/workflows/settings/scoped' && method === 'GET') {
      assert.equal(url.searchParams.get('keys'), settingKey)
      const scopeResult = policyScope.safeParse(url.searchParams.get('scope'))
      if (!scopeResult.success) return reject(route, 400, 'VALIDATION_ERROR')
      if (!administers()) return settingsForbidden(route)
      const scope = scopeResult.data
      const teamId = url.searchParams.get('teamId')
      if (scope === 'team' && teamId !== TEAM) return reject(route, 404, 'NOT_FOUND')
      return route.fulfill({ json: { data: { settings: [makeSetting(scope)] } } })
    }
    if (path === `/api/v1/workflows/settings/scoped/${settingKey}` && method === 'PUT') {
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
    setAudience: value => { audience = value }, tokens, failures, viewHosts,
    restore: name => temporarilyFailing.delete(name),
    managementReads: () => managementReads,
    handle: authenticated => async route => {
      try { await respond(route, authenticated) } catch (cause) {
        failures.push(String(cause))
        await route.fulfill({ status: 500 })
      }
    },
  }
}
