import { randomUUID } from 'node:crypto'
import {
  CommsCustomerImportBatchSchema, CommsCustomerImportMappingBodySchema, CommsCustomerSummarySchema, MeResponseSchema,
  SignedInAccountsResponseSchema,
} from '@nessie/schemas'

const json = (route, data) => route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json', status: 200 })
const fail = (route, code, status = 409) => route.fulfill({ contentType: 'application/json', status,
  body: JSON.stringify({ error: { code, message: 'Bounded import refusal' } }) })
const now = '2026-09-29T12:00:00.000Z'
const foreignUser = '66666666-6666-4666-8666-666666666667'
const property = (key, type, extra = {}) => ({ key, label: key === 'name' ? 'Name' : key === 'email' ? 'Email' : key,
  type, providerType: type, writable: true, required: false, hasDefault: false, multi: false, identity: null,
  isName: false, options: [], ...extra })
const emptyCounts = (total) => ({ total, imported: 0, skipped: 0, invalid: 0, failed: 0, uncertain: 0, pending: total })
const receipt = (ordinal, outcome = 'pending', code = null, key = null) => ({ ordinal, outcome, code,
  reason: code ? 'Safe bounded issue' : null, propertyKey: code === 'INVALID_EMAIL' ? 'email' : null,
  recordKey: key, retryEligible: outcome === 'uncertain' })

/** Mock only the import/provider HTTP boundary; the real router, facade and Dialog render. */
export const clientImportFixture = (createCommsFixtures, { modelFailure = false, total = 8, multiple = true } = {}) => {
  const base = createCommsFixtures()
  let batch = null
  let records = []
  let validationRows = []
  let foreign = false
  let me = null
  let cancelRefused = false
  let preparation = null
  let disclosure = false
  let fieldRefused = false
  let active = 0
  let maxActive = 0
  let stopAfterPage = false
  let sourceRevoked = false
  let replayWait = null
  let releaseReplay = () => {}
  const calls = []
  const objectId = 'native-import-contacts'
  const recordSchema = () => ({ kind: 'contacts', provider: 'deepcrm', teamId: base.ids.team,
    authorityId: 'import-crm-authority', objectId, objectType: 'contacts', nameField: 'name',
    authorityVersion: '1', schemaVersion: '1', canConfigure: true,
    fields: [{ key: 'name', label: 'Name', type: 'text', description: '', multiple: false, required: true,
      readOnly: false, custom: false, archivable: false, options: [], hasDefault: false },
    { key: 'preferred_language', label: 'Preferred language', type: 'text', description: '', multiple: false,
      required: false, readOnly: false, custom: true, archivable: true, options: [], hasDefault: false }] })
  const sources = [{ pageId: base.ids.reply, versionId: base.ids.space, title: 'Saved clients workbook',
    filename: 'clients.xlsx', savedAt: now, native: true }]
  const recordKey = (ordinal) => ({ provider: 'deepcrm', orgId: 'crm-org', teamId: base.ids.team, recordId: `imported-${ordinal}` })
  const currentMe = () => foreign ? { ...me, user: { ...me.user, id: foreignUser,
    displayName: 'Other Person', email: 'other@example.com' } } : me
  const captureMe = (options) => {
    const data = JSON.parse(options.body).data
    me = MeResponseSchema.parse({ ...data, auth: { ...data.auth, providerType: 'local-bootstrap' } })
  }
  const project = (url) => {
    const after = Number(url.searchParams.get('afterOrdinal') || 0)
    const limit = Number(url.searchParams.get('limit') || 25)
    const page = (rows) => rows.filter((row) => row.ordinal > after).slice(0, limit)
    const next = (rows, selected) => rows.some((row) => row.ordinal > (selected.at(-1)?.ordinal ?? after))
      ? selected.at(-1)?.ordinal ?? null : null
    const rows = page(records)
    const valid = page(validationRows)
    return CommsCustomerImportBatchSchema.parse({ ...batch, rows, nextRowCursor: next(records, rows),
      validation: batch.validation ? { ...batch.validation, rows: valid,
        nextRowCursor: next(validationRows, valid) } : null })
  }
  const reconcile = () => {
    batch.counts = emptyCounts(total)
    for (const row of records) { batch.counts.pending--; batch.counts[row.outcome]++ }
  }
  return {
    ...base, importCalls: calls, source: sources[0], get batch() { return batch },
    get maxActive() { return maxActive },
    setPreparation: (state) => { preparation = state }, refuseCancel: (value) => { cancelRefused = value },
    refuseDisclosure: (value) => { disclosure = value }, refuseFields: (value) => { fieldRefused = value },
    setForeign: () => { foreign = true },
    stopAfterPage: () => { stopAfterPage = true },
    allowRemainingPages: () => { stopAfterPage = false },
    revokeSource: () => { sourceRevoked = true },
    holdReplay: () => { replayWait = new Promise((resolve) => { releaseReplay = resolve }) },
    releaseReplay: () => releaseReplay(),
    expire: () => {
      batch.state = 'expired'; batch.sample = []; batch.columns = []; batch.mappings = []; batch.properties = []
      records = records.map((row) => ({ ...row, retryEligible: false }))
      batch.notice = null
    },
    async respond(route, request) {
      const url = new URL(request.url())
      const { pathname } = url
      const method = request.method()
      if (pathname === '/api/statuses' && method === 'GET') return json(route, [])
      if (pathname === '/api/auth/me') return base.respond({ fulfill: async (options) => {
        captureMe(options)
        return json(route, currentMe())
      } }, request)
      if (pathname === '/api/auth/accounts') {
        // Shell preflight may list accounts before its current-session request.
        if (!me) await base.respond({ fulfill: captureMe }, {
          url: () => 'https://fixture.example/api/auth/me', method: () => 'GET',
        })
        return json(route, SignedInAccountsResponseSchema.parse({ accounts: [{
          slot: '0123456789abcdef', user: { ...currentMe().user, id: foreignUser,
            displayName: 'Other Person', email: 'other@example.com' },
          auth: me.auth, context: me.context,
        }] }))
      }
      if (pathname === '/api/auth/refresh') {
        foreign = request.headers()['x-nessie-account-slot'] === '0123456789abcdef'
        return json(route, { me: currentMe(), token: foreign ? 'import-other-token' : 'connected-mail-e2e-token',
          accountSlot: foreign ? '0123456789abcdef' : null })
      }
      if (pathname === '/api/comms/crm-authorities') return json(route, {
        catalogEntryId: base.ids.endpoint,
        teams: [{ id: base.ids.team, name: 'Support', externalOrgId: 'org', externalTeamId: 'team', canConfigure: true },
          ...(multiple ? [{ id: base.ids.otherTeam, name: 'Sales', externalOrgId: 'org', externalTeamId: 'sales', canConfigure: true }] : [])],
        authorities: [base.ids.team, ...(multiple ? [base.ids.otherTeam] : [])].map((teamId) => ({ teamId,
          provider: 'deepcrm', externalOrgId: 'org', externalTeamId: teamId === base.ids.team ? 'team' : 'sales', providerAccountId: null,
          objectType: 'contacts', displayNameAttribute: 'name', emailAttribute: 'email', phoneAttribute: null })),
      })
      if (pathname.startsWith('/api/comms/crm-profiles/') && pathname.endsWith('/catalog'))
        return json(route, { ...recordSchema(),
          objects: [{ id: objectId, key: 'contacts', label: 'Contacts', nameField: 'name' }], relations: [],
          mapping: { version: 1, objects: { person: objectId }, relations: {}, presentations: [] },
          capabilities: Object.fromEntries(['records', 'objectDefinition', 'associationMetadata', 'associationWrite']
            .map((key) => [key, { state: 'ready' }])) })
      if (/\/comms\/customers\/deepcrm\/[^/]+\/imported-\d+\/fields$/.test(pathname)) {
        return fieldRefused ? fail(route, 'CRM_UNAUTHORIZED', 403) : json(route, { fields: [
          { key: 'preferred_language', label: 'Preferred language', type: 'text', values: ['Czech'] },
        ] })
      }
      if (/\/comms\/customers\/deepcrm\/[^/]+\/imported-\d+$/.test(pathname)) return json(route,
        CommsCustomerSummarySchema.parse({
          key: recordKey(Number(pathname.split('-').at(-1))), displayName: 'Imported client',
          fetchedAt: now, companyLabel: 'Import example',
          sourceVersion: '1',
        }))
      const importedRecordPath = new RegExp('/comms/crm-records/contacts/deepcrm/[^/]+'
        + '/(?:objects/native-import-contacts/)?records/imported-[0-9]+$')
      if (importedRecordPath.test(pathname)) {
        return fieldRefused ? fail(route, 'CRM_UNAUTHORIZED', 403) : json(route, {
          schema: recordSchema(),
          record: { id: pathname.split('/').at(-1), displayName: 'Imported client', version: '1',
            values: { name: 'Imported client', preferred_language: 'Czech' }, redactedKeys: [] },
        })
      }
      if (!pathname.startsWith('/api/comms/customer-imports')) return base.respond(route, request)
      calls.push({ pathname, method, body: request.postDataJSON(), search: url.search,
        authorization: request.headers().authorization })
      if (foreign) return fail(route, 'IMPORT_NOT_FOUND', 404)
      if (sourceRevoked && batch && pathname.includes(batch.id)) return fail(route, 'IMPORT_SOURCE_UNAVAILABLE', 404)
      if (pathname.endsWith('/sources')) {
        if (url.searchParams.has('query') && !url.searchParams.get('query').trim()) {
          return fail(route, 'VALIDATION_ERROR', 400)
        }
        return json(route, { sources, nextCursor: null })
      }
      if (method === 'POST' && pathname === '/api/comms/customer-imports') {
        if (disclosure) return fail(route, 'IMPORT_DISCLOSURE_WIDENING', 403)
        records = []
        validationRows = []
        const input = request.postDataJSON()
        batch = CommsCustomerImportBatchSchema.parse({
          id: randomUUID(), teamId: input.teamId, provider: 'deepcrm', state: 'source',
          source: input.source.kind === 'upload' ? { kind: 'upload', filename: input.source.filename, hash: 'sourcehash',
            pageId: null, versionId: null, savedAt: null, native: false }
            : { kind: 'document', filename: sources[0].filename, hash: 'sourcehash',
              pageId: input.source.pageId, versionId: input.source.versionId, savedAt: now, native: true },
          expiresAt: '2026-09-30T12:00:00.000Z',
          sheets: [{ name: 'Clients', rows: total + 1, columns: 5 }, { name: 'Archive', rows: 2, columns: 2 }],
          selection: null, columns: [], sample: [], properties: [], schemaHash: null, mappings: [], mappingHash: null,
          suggestion: { state: 'idle', code: null, message: null }, validation: null, counts: emptyCounts(0),
          rows: [], nextRowCursor: null, notice: null,
        })
        return json(route, project(url))
      }
      if (method === 'GET' && pathname.endsWith('/issues.csv')) return route.fulfill({
        contentType: 'text/csv', body: 'row,outcome,code\n9,invalid,INVALID_EMAIL\n',
        headers: { 'Content-Disposition': 'attachment; filename="client-import-issues.csv"' },
      })
      if (method === 'GET') return json(route, project(url))
      if (pathname.endsWith('/preview')) {
        batch.state = 'mapping'
        batch.selection = request.postDataJSON()
        batch.columns = [{ index: 0, header: 'Name' }, { index: 1, header: 'Email' },
          { index: 2, header: 'Name' }, { index: 3, header: '' }, { index: 4, header: 'Internal' }]
        batch.sample = [{ ordinal: 2, values: ['Private sample 784', 'robin@example.com', 'Duplicate heading', 'Czech', '<script>literal</script>'] }]
        batch.properties = [property('name', 'personal_name', { required: true, isName: true }),
          property('email', 'email', { identity: 'email' }), property('derived', 'text', { writable: false }),
          property('stage', 'enum', { required: true, hasDefault: true })]
        batch.mappings = batch.columns.map(({ index }) => ({ column: index, destination: index < 2 && !modelFailure
          ? { kind: 'existing', key: index === 0 ? 'name' : 'email' } : { kind: 'ignore' } }))
        batch.suggestion = { state: modelFailure ? 'manual_required' : 'suggested',
          code: modelFailure ? 'MODEL_UNAVAILABLE' : null, message: null }
        batch.counts = emptyCounts(total)
      } else if (pathname.endsWith('/suggest')) {
        batch.suggestion = { state: 'suggested', code: null, message: null }
        batch.mappings[0] = { column: 0, destination: { kind: 'existing', key: 'name' } }
        batch.mappings[1] = { column: 1, destination: { kind: 'existing', key: 'email' } }
      } else if (pathname.endsWith('/mapping')) {
        batch.mappings = CommsCustomerImportMappingBodySchema.parse(request.postDataJSON()).mappings
        batch.mappingHash = 'a'.repeat(64)
        batch.validation = null
      } else if (pathname.endsWith('/validate')) {
        validationRows = Array.from({ length: total }, (_, index) => receipt(index + 2,
          index === total - 1 ? 'invalid' : 'pending', index === total - 1 ? 'INVALID_EMAIL' : null))
        batch.validation = { counts: { ...emptyCounts(total), pending: total - 1, invalid: 1 },
          rows: [], nextRowCursor: null }
      } else if (pathname.endsWith('/confirm')) {
        if (preparation) {
          batch.state = preparation
          batch.notice = { code: preparation === 'denied' ? 'CRM_PROPERTY_DENIED' : `CRM_${preparation.toUpperCase()}`,
            message: 'Preparation refused' }
        }
        else { batch.state = 'ready'; batch.mappingHash = 'b'.repeat(64); batch.notice = null }
      } else if (pathname.endsWith('/execute-next-page')) {
        if (request.postDataJSON().mappingHash !== 'b'.repeat(64)) return fail(route, 'IMPORT_MAPPING_CHANGED')
        active++; maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 250))
        const first = records.length
        for (let index = first; index < Math.min(first + 5, total); index++) {
          const ordinal = index + 2
          const outcome = ['imported', 'skipped', 'invalid', 'failed', 'uncertain'][index] ?? 'imported'
          const code = outcome === 'skipped' ? 'FILE_DUPLICATE' : outcome === 'invalid' ? 'INVALID_EMAIL'
            : outcome === 'failed' ? 'CRM_UPSTREAM_ERROR' : outcome === 'uncertain' ? 'WRITE_UNCERTAIN' : null
          records.push(receipt(ordinal, outcome, code, outcome === 'imported' ? recordKey(ordinal) : null))
        }
        active--
        reconcile()
        batch.state = batch.counts.pending > 0 ? 'importing' : batch.counts.uncertain ? 'blocked' : 'completed'
        if (batch.state === 'blocked') batch.notice = { code: 'UNCERTAIN_WRITES', message: 'Unknown record write' }
        if (stopAfterPage && batch.counts.pending > 0) {
          batch.state = 'blocked'; batch.notice = { code: 'IMPORT_AUTHORITY_CHANGED', message: 'Authority changed' }
        }
      } else if (pathname.endsWith('/retry-row')) {
        if (replayWait) await replayWait
        const ordinal = request.postDataJSON().ordinal
        records = records.map((row) => row.ordinal === ordinal ? receipt(ordinal, 'imported', null, recordKey(ordinal)) : row)
        reconcile()
        batch.state = batch.counts.pending > 0 ? 'importing' : 'completed'
        batch.notice = null
      } else if (pathname.endsWith('/cancel')) {
        if (cancelRefused) return fail(route, 'CRM_UNAUTHORIZED', 403)
        batch.state = 'cancelled'
      }
      return json(route, project(url))
    },
  }
}
