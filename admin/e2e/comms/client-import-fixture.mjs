import { randomUUID } from 'node:crypto'
import {
  CommsContactListSchema, CommsContactListsResponseSchema, CommsCustomerImportBatchSchema, CommsCustomerImportChoiceSchema,
  CommsCustomerImportMappingBodySchema, CommsCustomerImportPeopleSchema, CommsCustomerSummarySchema,
  CommsImportSourcesSchema, MeResponseSchema, SignedInAccountsResponseSchema,
} from '@nessie/schemas'

const json = (route, data, status = 200) =>
  route.fulfill({ body: JSON.stringify({ data }), contentType: 'application/json', status })
const fail = (route, code, status = 409) => route.fulfill({ contentType: 'application/json', status,
  body: JSON.stringify({ error: { code, message: 'Bounded import refusal' } }) })
const now = '2026-09-29T12:00:00.000Z'
const foreignUser = '66666666-6666-4666-8666-666666666667'
const PEOPLE_PAGE = 1000
const property = (key, type, extra = {}) => ({ key, label: key === 'name' ? 'Name' : key === 'email' ? 'Email' : key,
  type, providerType: type, writable: true, required: false, hasDefault: false, multi: false, identity: null,
  isName: false, options: [], ...extra })
const emptyCounts = (total) => ({ total, imported: 0, skipped: 0, invalid: 0, failed: 0, uncertain: 0, pending: total })
const receipt = (ordinal, outcome = 'pending', code = null, key = null) => ({ ordinal, outcome, code,
  reason: code ? 'Safe bounded issue' : null, propertyKey: code === 'INVALID_EMAIL' ? 'email' : null,
  recordKey: key, retryEligible: outcome === 'uncertain' })
/** How the chosen rows come out, by their place among those chosen: one of each outcome, then all in. */
const OUTCOMES = [
  ['imported', null], ['skipped', 'EXISTING_IDENTITY'], ['failed', 'CRM_UPSTREAM_ERROR'], ['uncertain', 'WRITE_UNCERTAIN'],
]

/**
 * Mocks only the import, list and source HTTP boundary; the real router,
 * facades and dialog render. `total` is the staged rows, the last of which
 * cannot be added; `sources` is what the server offers besides a file.
 */
export const clientImportFixture = (createCommsFixtures, {
  modelFailure = false, total = 8, mailchimp = true, linkedin = false,
  text = true, superAdmin = false,
} = {}) => {
  const base = createCommsFixtures()
  let batch = null
  let records = []
  let chosen = null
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
  let reads = 0
  let session = null
  let renameRefused = false
  let renameWait = null
  const lists = []
  const members = new Map()
  const calls = []
  const objectId = 'native-import-contacts'
  const recordSchema = () => ({ kind: 'contacts', provider: 'deepcrm', teamId: base.ids.team,
    authorityId: 'import-crm-authority', objectId, objectType: 'contacts', nameField: 'name',
    authorityVersion: '1', schemaVersion: '1', canConfigure: true,
    fields: [{ key: 'name', label: 'Name', type: 'text', description: '', multiple: false, required: true,
      readOnly: false, custom: false, archivable: false, options: [], hasDefault: false },
    { key: 'preferred_language', label: 'Preferred language', type: 'text', description: '', multiple: false,
      required: false, readOnly: false, custom: true, archivable: true, options: [], hasDefault: false }] })
  const saved = [{ pageId: base.ids.reply, versionId: base.ids.space, title: 'Saved clients workbook',
    filename: 'clients.xlsx', savedAt: now, native: true }]
  const recordKey = (ordinal) => ({ provider: 'deepcrm', orgId: 'crm-org', teamId: base.ids.team, recordId: `imported-${ordinal}` })
  const summary = (recordId) => CommsCustomerSummarySchema.parse({
    key: { ...recordKey(0), recordId }, displayName: `Imported ${recordId.split('-').at(-1)}`, fetchedAt: now,
    companyLabel: 'Import example', sourceVersion: '1', emails: [`${recordId}@example.com`], phones: [],
  })
  const currentMe = () => foreign ? { ...me, user: { ...me.user, id: foreignUser,
    displayName: 'Other Person', email: 'other@example.com' } } : me
  const captureMe = (options) => {
    const data = JSON.parse(options.body).data
    me = MeResponseSchema.parse({ ...data, auth: { ...data.auth, providerType: 'local-bootstrap' },
      user: { ...data.user, superAdmin } })
  }
  const ordinals = () => Array.from({ length: total }, (_, index) => index + 2)
  const listView = (list) => CommsContactListSchema.parse({ ...list, count: members.get(list.id)?.length ?? 0 })
  const project = (url) => {
    const after = Number(url.searchParams.get('afterOrdinal') || 0)
    const limit = Number(url.searchParams.get('limit') || 25)
    const rows = records.filter((row) => row.ordinal > after).slice(0, limit)
    const more = records.some((row) => row.ordinal > (rows.at(-1)?.ordinal ?? after))
    return CommsCustomerImportBatchSchema.parse({ ...batch, rows,
      nextRowCursor: more ? rows.at(-1)?.ordinal ?? null : null,
      existingRows: records.filter((row) => row.code === 'EXISTING_IDENTITY').length })
  }
  const reconcile = () => {
    batch.counts = emptyCounts(batch.counts.total)
    for (const row of records) { batch.counts.pending--; batch.counts[row.outcome]++ }
  }
  const prepare = (suggested) => {
    batch.state = 'mapping'
    batch.columns = [{ index: 0, header: 'Name' }, { index: 1, header: 'Email' },
      { index: 2, header: 'Name' }, { index: 3, header: '' }, { index: 4, header: 'Internal' }]
    batch.sample = [{ ordinal: 2, values: ['Private sample 784', 'robin@example.com', 'Duplicate heading', 'Czech', '<script>literal</script>'] }]
    batch.properties = [property('name', 'personal_name', { required: true, isName: true }),
      property('email', 'email', { identity: 'email' }), property('derived', 'text', { writable: false }),
      property('stage', 'enum', { required: true, hasDefault: true })]
    batch.mappings = batch.columns.map(({ index }) => ({ column: index, destination: index < 2 && suggested
      ? { kind: 'existing', key: index === 0 ? 'name' : 'email' } : { kind: 'ignore' } }))
    batch.suggestion = { state: suggested ? 'suggested' : 'manual_required',
      code: suggested ? null : 'MODEL_UNAVAILABLE', message: null }
    batch.counts = emptyCounts(total)
    batch.mappingHash = suggested ? 'a'.repeat(64) : null
  }
  return {
    ...base, importCalls: calls, source: saved[0], lists, members, get batch() { return batch },
    get maxActive() { return maxActive },
    refuseRename: (value) => { renameRefused = value },
    holdRename: (wait) => { renameWait = wait },
    addList: (name, recordIds = []) => {
      const list = { id: randomUUID(), name, createdAt: now }
      lists.push(list); members.set(list.id, [...recordIds])
      return list
    },
    setPreparation: (state) => { preparation = state }, refuseCancel: (value) => { cancelRefused = value },
    refuseDisclosure: (value) => { disclosure = value }, refuseFields: (value) => { fieldRefused = value },
    setForeign: () => { foreign = true },
    stopAfterPage: () => { stopAfterPage = true },
    allowRemainingPages: () => { stopAfterPage = false },
    revokeSource: () => { sourceRevoked = true },
    holdReplay: () => { replayWait = new Promise((resolve) => { releaseReplay = resolve }) },
    releaseReplay: () => releaseReplay(),
    /** A day on: the staged contents are erased and only the receipts remain. */
    expire: () => {
      batch.state = 'expired'; batch.sample = []; batch.columns = []; batch.mappings = []; batch.properties = []
      records = records.map((row) => ({ ...row, retryEligible: false }))
      batch.notice = null
    },
    /** The sign-in the dialog is waiting on comes back from the service. */
    authorize: () => { session = { ...session, status: 'authorized', account: 'Acme Newsletters' } },
    async respond(route, request) {
      const url = new URL(request.url())
      const { pathname } = url
      const method = request.method()
      if (pathname === '/api/v1/identity/statuses' && method === 'GET') return json(route, [])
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
      if (pathname === '/api/v1/comms/crm-authorities') return json(route, {
        catalogEntryId: base.ids.endpoint,
        teams: [{ id: base.ids.team, name: 'Support', externalOrgId: 'org', externalTeamId: 'team', canConfigure: true }],
        authorities: [{ teamId: base.ids.team, provider: 'deepcrm', externalOrgId: 'org', externalTeamId: 'team',
          providerAccountId: null, objectType: 'contacts', displayNameAttribute: 'name', emailAttribute: 'email',
          phoneAttribute: null }],
      })
      if (pathname.startsWith('/api/v1/comms/crm-profiles/') && pathname.endsWith('/catalog'))
        return json(route, { ...recordSchema(),
          objects: [{ id: objectId, key: 'contacts', label: 'Contacts', nameField: 'name' }], relations: [],
          mapping: { version: 1, objects: { person: objectId }, relations: {}, presentations: [] },
          capabilities: Object.fromEntries(['records', 'objectDefinition', 'associationMetadata', 'associationWrite']
            .map((key) => [key, { state: 'ready' }])) })
      if (pathname.startsWith('/api/v1/comms/crm-records/contacts/') && pathname.endsWith('/schema')) return json(route, recordSchema())
      if (/\/comms\/customers\/deepcrm\/[^/]+\/imported-\d+\/fields$/.test(pathname)) {
        return fieldRefused ? fail(route, 'CRM_UNAUTHORIZED', 403) : json(route, { fields: [
          { key: 'preferred_language', label: 'Preferred language', type: 'text', values: ['Czech'] },
        ] })
      }
      if (/\/comms\/customers\/deepcrm\/[^/]+\/imported-\d+$/.test(pathname)) return json(route,
        { ...summary(pathname.split('/').at(-1)), displayName: 'Imported client' })
      const importedRecordPath = new RegExp('/comms/crm-records/contacts/deepcrm/[^/]+'
        + '/(?:objects/native-import-contacts/)?records/imported-[0-9]+$')
      if (importedRecordPath.test(pathname)) {
        return fieldRefused ? fail(route, 'CRM_UNAUTHORIZED', 403) : json(route, {
          schema: recordSchema(),
          record: { id: pathname.split('/').at(-1), displayName: 'Imported client', version: '1',
            values: { name: 'Imported client', preferred_language: 'Czech' }, redactedKeys: [] },
        })
      }
      // The team's CRM records, as People and the record pickers read them.
      if (pathname === '/api/v1/comms/customers' && method === 'GET') return json(route, {
        records: records.filter((row) => row.recordKey).map((row) => summary(row.recordKey.recordId)),
        scopes: [{ teamId: base.ids.team, provider: 'deepcrm', status: 'ready', nextCursor: null }], nextCursor: null,
      })
      if (pathname === '/api/v1/comms/contacts' && method === 'GET' && url.searchParams.has('listId')) {
        const ids = members.get(url.searchParams.get('listId'))
        if (!ids) return fail(route, 'CONTACT_LIST_NOT_FOUND', 404)
        return json(route, { rows: ids.map((id) => ({ kind: 'record', record: summary(id), seed: id })),
          meta: { hasMore: false, nextCursor: null, prevCursor: null, total: ids.length } })
      }
      // People: everyone the imports added, none of whom has written yet; nobody waits outside the CRM.
      if (pathname === '/api/v1/comms/contacts' && method === 'GET') {
        const rows = url.searchParams.get('view') === 'unlinked' ? []
          : records.filter((row) => row.recordKey).map((row) => ({
            kind: 'record', record: summary(row.recordKey.recordId), seed: row.recordKey.recordId }))
        return json(route, { rows, meta: { hasMore: false, nextCursor: null, prevCursor: null, total: rows.length } })
      }
      // An imported person's record page asks what newsletters know of them: nothing yet.
      if (pathname.startsWith('/api/v1/comms/newsletter/records/') && method === 'GET') {
        return json(route, { recent: [], skipped: [] })
      }
      if (pathname.startsWith('/api/v1/comms/contact-lists')) return this.respondLists(route, request, pathname, method)
      if (pathname.startsWith('/api/v1/comms/import-sources')) return this.respondSources(route, request, pathname, method)
      if (!pathname.startsWith('/api/v1/comms/customer-imports')) return base.respond(route, request)
      calls.push({ pathname, method, body: request.postDataJSON(), search: url.search,
        authorization: request.headers().authorization })
      if (foreign) return fail(route, 'IMPORT_NOT_FOUND', 404)
      if (sourceRevoked && batch && pathname.includes(batch.id)) return fail(route, 'IMPORT_SOURCE_UNAVAILABLE', 404)
      if (pathname.endsWith('/sources')) return json(route, { sources: saved, nextCursor: null })
      if (method === 'POST' && pathname === '/api/v1/comms/customer-imports') {
        if (disclosure) return fail(route, 'IMPORT_DISCLOSURE_WIDENING', 403)
        records = []
        chosen = null
        reads = 0
        const { source, teamId } = request.postDataJSON()
        const remote = ['mailchimp', 'linkedin'].includes(source.kind)
        batch = CommsCustomerImportBatchSchema.parse({
          id: randomUUID(), teamId, provider: 'deepcrm', state: remote ? 'reading' : 'source',
          source: { kind: source.kind, hash: 'sourcehash', native: source.kind === 'document',
            filename: source.kind === 'upload' ? source.filename : source.kind === 'document' ? saved[0].filename : '',
            pageId: source.pageId ?? null, versionId: source.versionId ?? null,
            savedAt: source.kind === 'document' ? now : null,
            label: source.kind === 'mailchimp' ? 'Newsletter' : null },
          expiresAt: '2026-09-30T12:00:00.000Z', reading: remote ? { rows: 0 } : null,
          sheets: [{ name: 'Clients', rows: total + 1, columns: 5 }, { name: 'Archive', rows: 2, columns: 2 }],
          selection: null, columns: [], sample: [], properties: [], schemaHash: null, mappings: [], mappingHash: null,
          suggestion: { state: 'idle', code: null, message: null }, validation: null, counts: emptyCounts(0),
          rows: [], nextRowCursor: null, notice: null,
        })
        return json(route, project(url), 201)
      }
      if (method === 'GET' && pathname.endsWith('/issues.csv')) return route.fulfill({
        contentType: 'text/csv', body: 'row,outcome,code\n9,invalid,INVALID_EMAIL\n',
        headers: { 'Content-Disposition': 'attachment; filename="client-import-issues.csv"' },
      })
      if (method === 'GET' && pathname.endsWith('/people')) {
        const after = Number(url.searchParams.get('afterOrdinal') || 0)
        const page = ordinals().filter((ordinal) => ordinal > after).slice(0, PEOPLE_PAGE)
        const last = page.at(-1)
        return json(route, CommsCustomerImportPeopleSchema.parse({
          people: page.map((ordinal) => ({ ordinal, name: `Person ${ordinal}`, details: [`p${ordinal}@example.com`, 'Acme s.r.o.'],
            issue: ordinal === total + 1 ? { code: 'INVALID_EMAIL', reason: 'Bounded', propertyKey: 'email' } : null })),
          nextCursor: last !== undefined && last < total + 1 ? last : null, total, addable: total - 1, blank: 1,
        }))
      }
      if (method === 'GET') return json(route, project(url))
      if (pathname.endsWith('/read')) {
        // Another service takes two requests to read: the dialog asks until it is done.
        await new Promise((resolve) => setTimeout(resolve, 400))
        reads++
        batch.reading = reads < 2 ? { rows: 500 } : null
        batch.state = reads < 2 ? 'reading' : 'source'
      } else if (pathname.endsWith('/prepare')) {
        batch.selection = { sheet: 'Clients', headerRow: 1 }
        prepare(!modelFailure)
      } else if (pathname.endsWith('/preview')) {
        batch.selection = request.postDataJSON()
        prepare(!modelFailure)
        batch.mappingHash = null
      } else if (pathname.endsWith('/suggest')) {
        batch.suggestion = { state: 'suggested', code: null, message: null }
        batch.mappings[0] = { column: 0, destination: { kind: 'existing', key: 'name' } }
        batch.mappings[1] = { column: 1, destination: { kind: 'existing', key: 'email' } }
      } else if (pathname.endsWith('/mapping')) {
        batch.mappings = CommsCustomerImportMappingBodySchema.parse(request.postDataJSON()).mappings
        batch.mappingHash = 'a'.repeat(64)
      } else if (pathname.endsWith('/choice')) {
        const choice = CommsCustomerImportChoiceSchema.parse(request.postDataJSON())
        if (choice.listId && !members.has(choice.listId)) return fail(route, 'CONTACT_LIST_NOT_FOUND', 404)
        chosen = choice.includedOrdinals
        batch.listId = choice.listId
        batch.chosenRows = chosen ? chosen.length : null
        batch.counts = emptyCounts(chosen ? chosen.length : total)
      } else if (pathname.endsWith('/confirm')) {
        if (preparation) {
          batch.state = preparation
          batch.notice = { code: preparation === 'denied' ? 'CRM_PROPERTY_DENIED' : `CRM_${preparation.toUpperCase()}`,
            message: 'Preparation refused' }
        } else { batch.state = 'ready'; batch.mappingHash = 'b'.repeat(64); batch.notice = null }
      } else if (pathname.endsWith('/execute-next-page')) {
        if (request.postDataJSON().mappingHash !== 'b'.repeat(64)) return fail(route, 'IMPORT_MAPPING_CHANGED')
        active++; maxActive = Math.max(maxActive, active)
        await new Promise((resolve) => setTimeout(resolve, 250))
        const rows = chosen ?? ordinals()
        const first = records.length
        for (let index = first; index < Math.min(first + 5, rows.length); index++) {
          const [outcome, code] = OUTCOMES[index] ?? OUTCOMES[0]
          const key = outcome === 'imported' || outcome === 'skipped' ? recordKey(rows[index]) : null
          records.push(receipt(rows[index], outcome, code, key))
          // Whoever is in, new or already there, joins the chosen list.
          if (key && batch.listId) members.get(batch.listId)?.push(key.recordId)
        }
        active--
        reconcile()
        batch.state = batch.counts.pending > 0 ? 'importing' : batch.counts.uncertain ? 'blocked' : 'completed'
        if (batch.state === 'blocked') batch.notice = { code: 'UNCERTAIN_WRITES', message: 'Unknown record write' }
        if (stopAfterPage && batch.counts.pending > 0) {
          batch.state = 'blocked'; batch.notice = { code: 'CRM_UNAVAILABLE', message: 'CRM unavailable' }
        }
      } else if (pathname.endsWith('/retry-row')) {
        if (replayWait) await replayWait
        const { ordinal } = request.postDataJSON()
        records = records.map((row) => row.ordinal === ordinal ? receipt(ordinal, 'imported', null, recordKey(ordinal)) : row)
        reconcile()
        batch.state = batch.counts.pending > 0 ? 'importing' : 'completed'
        batch.notice = null
      } else if (pathname.endsWith('/cancel')) {
        if (cancelRefused) return fail(route, 'CRM_UNAUTHORIZED', 403)
        batch.state = 'cancelled'
        batch.notice = { code: 'IMPORT_CANCELLED', message: 'Cancelled' }
      }
      return json(route, project(url))
    },
    async respondLists(route, request, pathname, method) {
      const path = /^\/api\/v1\/comms\/contact-lists(?:\/([^/]+)(\/members)?)?$/.exec(pathname)
      if (!path) return fail(route, 'NOT_FOUND', 404)
      const [, id, membership] = path
      const list = lists.find((row) => row.id === id)
      calls.push({ pathname, method, body: request.postDataJSON() })
      if (!id && method === 'GET') return json(route, CommsContactListsResponseSchema.parse({ lists: lists.map(listView) }))
      const named = () => request.postDataJSON().name.trim()
      const taken = (name) => lists.some((row) => row.id !== id && row.name.toLowerCase() === name.toLowerCase())
      if (!id && method === 'POST') {
        if (taken(named())) return fail(route, 'CONTACT_LIST_NAME_TAKEN')
        const made = { id: randomUUID(), name: named(), createdAt: now }
        lists.push(made); members.set(made.id, [])
        return json(route, listView(made), 201)
      }
      if (!id) return fail(route, 'METHOD_NOT_ALLOWED', 405)
      if (!list) return fail(route, 'CONTACT_LIST_NOT_FOUND', 404)
      if (membership) {
        if (method !== 'POST' && method !== 'DELETE') return fail(route, 'METHOD_NOT_ALLOWED', 405)
        const { recordIds } = request.postDataJSON()
        const current = members.get(id)
        const next = method === 'POST' ? [...new Set([...current, ...recordIds])]
          : current.filter((recordId) => !recordIds.includes(recordId))
        members.set(id, next)
        return json(route, { changed: Math.abs(next.length - current.length), list: listView(list) })
      }
      if (method === 'GET') return json(route, listView(list))
      if (method === 'PATCH') {
        if (renameRefused) return fail(route, 'UNAVAILABLE', 503)
        if (renameWait) await renameWait
        if (taken(named())) return fail(route, 'CONTACT_LIST_NAME_TAKEN')
        list.name = named()
        return json(route, listView(list))
      }
      if (method !== 'DELETE') return fail(route, 'METHOD_NOT_ALLOWED', 405)
      lists.splice(lists.indexOf(list), 1); members.delete(id)
      return route.fulfill({ status: 204 })
    },
    respondSources(route, request, pathname, method) {
      calls.push({ pathname, method, body: request.postDataJSON() })
      if (pathname === '/api/v1/comms/import-sources') return json(route, CommsImportSourcesSchema.parse({
        mailchimp: { available: mailchimp }, linkedin: { available: linkedin }, text: { available: text },
      }))
      if (pathname.endsWith('/connect')) {
        const provider = pathname.split('/')[5]
        session = { id: randomUUID(), provider, status: 'pending', failure: null, account: null }
        return json(route, { authorizeUrl: `https://sign-in.example.test/${provider}?state=fixture`, sessionId: session.id })
      }
      if (pathname.endsWith('/audiences')) return json(route, { choices: [
        { id: 'a1', name: 'Newsletter', count: 1840 }, { id: 'a2', name: 'Workshop alumni', count: 96 }] })
      return session && pathname.endsWith(session.id) ? json(route, session) : fail(route, 'NOT_FOUND', 404)
    },
  }
}
