/* Durable ownership of native release operations, window pins and cache retirement. */
(() => {
  const DATABASE = 'nessie-native-admin-v1'
  const MAX_OPERATION_MS = 4 * 60 * 1000
  const CLIENT_GRACE_MS = 60_000
  const RESULT_RETENTION_MS = 24 * 60 * 60 * 1000
  const emptyState = () => ({ active: null, selected: null, previous: null, dismissed: null, generation: 0 })
  let database
  const failure = (code) => Object.assign(new Error(code), { code })
  const open = () => database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('records')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => { database = undefined; reject(request.error) }
  })
  const read = async (key) => {
    const db = await open()
    return new Promise((resolve, reject) => {
      const request = db.transaction('records').objectStore('records').get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  // All ownership changes share this read/write transaction. CacheStorage
  // deletion runs only after an unreferenced name is durably marked retiring.
  const transaction = async (change) => {
    const db = await open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction('records', 'readwrite')
      const store = tx.objectStore('records')
      const request = store.getAll()
      let result
      let error
      request.onsuccess = () => {
        const rows = new Map(request.result.map((record) => [record.key, record]))
        const put = (key, value) => { const record = { ...value, key }; rows.set(key, record); store.put(record, key) }
        const remove = (key) => { rows.delete(key); store.delete(key) }
        try { result = change({ rows, put, remove }) }
        catch (cause) { error = cause; tx.abort() }
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(error ?? tx.error)
      tx.onerror = () => reject(error ?? tx.error)
    })
  }
  const current = (rows) => rows.get('state') ?? emptyState()
  const operation = (rows, id, now = Date.now()) => {
    const value = rows.get(`operation:${id}`)
    if (!value || value.status !== 'preparing') throw failure('operation-stopped')
    if (value.deadline <= now) throw failure('operation-expired')
    return value
  }
  const state = async () => await read('state') ?? emptyState()
  const begin = (input) => transaction(({ rows, put }) => {
    const now = Date.now()
    const previous = rows.get(`operation:${input.id}`)
    if (previous) {
      if (previous.version !== input.version || previous.owner !== input.owner) throw failure('operation-conflict')
      return previous
    }
    if (!Number.isFinite(input.deadline) || input.deadline <= now || input.deadline > now + MAX_OPERATION_MS
      || !Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration < 0) throw failure('invalid-operation')
    const selected = current(rows)
    const pinned = rows.get(`client:${input.owner}`)
    if (input.kind === 'seed' && (selected.selected ?? selected.active) !== input.version
      && !(pinned?.version === input.version && rows.get(`cache:${pinned.cacheName}`)?.phase === 'complete')) {
      throw failure('seed-version')
    }
    const value = { ...input, status: 'preparing', startedAt: now, updatedAt: now, cacheName: null }
    put(`operation:${input.id}`, value)
    return value
  })
  const attach = (id) => transaction(({ rows, put }) => {
    const op = operation(rows, id)
    const release = rows.get(`release:${op.version}`)
    if (!release || rows.get(`cache:${release.cacheName}`)?.phase !== 'complete') return null
    put(op.key, { ...op, cacheName: release.cacheName })
    return release
  })
  const startCache = (id, cacheName) => transaction(({ rows, put }) => {
    const op = operation(rows, id)
    put(`cache:${cacheName}`, { cacheName, version: op.version, phase: 'staging', owner: id })
    put(op.key, { ...op, cacheName })
  })
  const completeCache = (id, release) => transaction(({ rows, put }) => {
    const op = operation(rows, id)
    const cache = rows.get(`cache:${release.cacheName}`)
    if (op.cacheName !== release.cacheName || cache?.phase !== 'staging' || cache.owner !== id) {
      throw failure('cache-retired')
    }
    put(cache.key, { ...cache, phase: 'complete' })
    put(`release:${release.version}`, release)
    return release
  })
  const commit = (id) => transaction(({ rows, put }) => {
    const op = operation(rows, id)
    const old = current(rows)
    const release = rows.get(`release:${op.version}`)
    if (!release || release.cacheName !== op.cacheName
      || rows.get(`cache:${op.cacheName}`)?.phase !== 'complete') throw failure('cache-retired')
    if (op.kind === 'accept' && old.generation !== op.expectedGeneration && old.active !== op.version) {
      put(op.key, { ...op, status: 'conflict', updatedAt: Date.now() })
      return { operation: { ...op, status: 'conflict' }, ...old }
    }
    if (op.kind === 'seed' && old.selected !== op.version && !old.active) throw failure('seed-version')
    const selected = op.kind === 'seed' && old.active ? old : { ...old, active: op.version, selected: op.version,
      previous: old.active && old.active !== op.version ? old.active : old.previous,
      generation: old.selected === op.version ? old.generation : old.generation + 1,
      dismissed: op.kind === 'seed' ? old.dismissed : null }
    put('state', selected)
    const result = { ...op, status: 'committed', updatedAt: Date.now(), resultVersion: selected.active }
    put(op.key, result)
    return { operation: result, ...selected }
  })
  const stop = (id, status = 'cancelled', missing) => transaction(({ rows, put }) => {
    const op = rows.get(`operation:${id}`)
    if (!op) {
      if (!missing) return null
      const tombstone = { ...missing, id, status, deadline: Date.now(), startedAt: Date.now(), updatedAt: Date.now() }
      put(`operation:${id}`, tombstone)
      return tombstone
    }
    if (op.status !== 'preparing') return op
    const value = { ...op, status, updatedAt: Date.now() }
    put(op.key, value)
    return value
  })
  const dismiss = (version) => transaction(({ rows, put }) => {
    const old = current(rows)
    const value = { ...old, dismissed: version, generation: old.generation + 1 }
    put('state', value)
    return value
  })
  const pinRecord = ({ rows, put }, clientId, version) => {
    const old = rows.get(`client:${clientId}`)
    const release = rows.get(`release:${version}`)
    if (!release) return null
    const cacheName = old?.version === version && rows.get(`cache:${old.cacheName}`)?.phase === 'complete'
      ? old.cacheName : release.cacheName
    if (rows.get(`cache:${cacheName}`)?.phase !== 'complete') return null
    put(`client:${clientId}`, { version, cacheName, touchedAt: Date.now() })
    return { ...release, cacheName }
  }
  const pin = (clientId, version) => transaction((context) => pinRecord(context, clientId, version))
  const clientState = (clientId, version) => transaction((context) => {
    const { rows, put } = context
    let selected = current(rows)
    if (!selected.selected && !selected.active) {
      selected = { ...selected, selected: version, generation: selected.generation + 1 }
      put('state', selected)
    }
    const previous = rows.get(`client:${clientId}`)
    const hasPin = previous?.version === version && rows.get(`cache:${previous.cacheName}`)?.phase === 'complete'
    const allowed = hasPin || (selected.selected ?? selected.active) === version
    const release = allowed ? pinRecord(context, clientId, version) : null
    return { ...selected, pinnedVersion: release?.version ?? null }
  })
  const pinNavigation = (clientId) => transaction(({ rows, put }) => {
    const selected = current(rows).selected ?? current(rows).active
    const release = selected && rows.get(`release:${selected}`)
    if (!release || rows.get(`cache:${release.cacheName}`)?.phase !== 'complete') return null
    if (clientId) put(`client:${clientId}`, { version: selected, cacheName: release.cacheName, touchedAt: Date.now() })
    return release
  })
  const pinnedRelease = async (clientId) => {
    const pinned = clientId && await read(`client:${clientId}`)
    const release = pinned && await read(`release:${pinned.version}`)
    return release ? { ...release, cacheName: pinned.cacheName } : null
  }
  const retire = (liveClients, sampledAt) => transaction(({ rows, put, remove }) => {
    const now = Date.now()
    const selected = current(rows)
    const versions = new Set([selected.selected, selected.active, selected.previous])
    const names = new Set()
    for (const record of rows.values()) {
      if (record.key.startsWith('client:')) {
        if (!liveClients.has(record.key.slice(7)) && record.touchedAt + CLIENT_GRACE_MS < sampledAt) remove(record.key)
        else { versions.add(record.version); names.add(record.cacheName) }
      }
      if (record.key.startsWith('operation:')) {
        const ownerGone = !liveClients.has(record.owner) && record.startedAt + CLIENT_GRACE_MS < sampledAt
        if (record.status === 'preparing' && (record.deadline <= now || ownerGone)) {
          put(record.key, { ...record, status: 'cancelled', updatedAt: now })
        } else if (record.status === 'preparing' && record.cacheName) names.add(record.cacheName)
        else if (record.status !== 'preparing' && record.updatedAt + RESULT_RETENTION_MS < now) remove(record.key)
      }
    }
    for (const version of versions) {
      const release = version && rows.get(`release:${version}`)
      if (release) names.add(release.cacheName)
    }
    const retired = []
    for (const record of rows.values()) {
      if (record.key.startsWith('cache:') && !names.has(record.cacheName)) {
        put(record.key, { ...record, phase: 'retiring' }); retired.push(record.cacheName)
      }
      if (record.key.startsWith('release:') && !versions.has(record.version)
        && !names.has(record.cacheName)) remove(record.key)
    }
    return retired
  })
  const forgetRetired = (names) => transaction(({ rows, remove }) => {
    for (const name of names) if (rows.get(`cache:${name}`)?.phase === 'retiring') remove(`cache:${name}`)
  })
  self.nessieNativeAdminStore = { MAX_OPERATION_MS, failure, read, state, clientState, begin, attach, startCache,
    completeCache, commit, stop, dismiss, pin, pinNavigation, pinnedRelease, retire, forgetRetired,
    assertPreparing: async (id) => operation(new Map([[`operation:${id}`, await read(`operation:${id}`)]]), id) }
})()
