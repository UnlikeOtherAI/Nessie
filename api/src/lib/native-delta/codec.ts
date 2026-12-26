import { createHash } from 'node:crypto'

/**
 * Deterministic canonical JSON + structural delta codec (`nd1`) shared between
 * the API and native iOS/Android apps.
 *
 * Wire format:
 * - Object patch: { "$d": "o", "s"?: Record<string, DeltaOrValue>, "r"?: string[] }
 * - Array patch:  { "$d": "a", "k": string, "u"?: Record<string, DeltaOrValue>, "a"?: unknown[], "r"?: string[],
 *                   "o"?: string[] }
 * - Value escape:  { "$d": "v", "v": unknown }
 */

const DELTA_TAG = '$d'

/**
 * Ordered candidate unique string keys for element-wise array delta diffing.
 * Wire format carries `"k": <field>` so clients reconstruct any supported key.
 */
const ARRAY_KEY_CANDIDATES = [
  'id',
  'linkId',
  'userId',
  'channelId',
  'projectId',
  'rootMessageId',
  'recordId',
  'taskId',
  'requestId',
  'agentId',
  'key',
  'teamId',
  'date',
  'value',
] as const

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const SURROGATE_RE = /[\uD800-\uDFFF]/

const escapeJsonString = (value: string): string => {
  // Fast path: when there are no UTF-16 surrogates, native V8 JSON.stringify
  // matches RFC 8785 string escaping identically and is 10–20x faster.
  if (!SURROGATE_RE.test(value)) return JSON.stringify(value)
  // Replace lone surrogates with U+FFFD so hashes match UTF-8 encoders across Node/Swift/Kotlin.
  let out = '"'
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = i + 1 < value.length ? value.charCodeAt(i + 1) : 0
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += value.slice(i, i + 2)
        i += 1
      } else {
        out += '\uFFFD'
      }
      continue
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      out += '\uFFFD'
      continue
    }
    if (code === 0x22) out += '\\"'
    else if (code === 0x5c) out += '\\\\'
    else if (code === 0x08) out += '\\b'
    else if (code === 0x0c) out += '\\f'
    else if (code === 0x0a) out += '\\n'
    else if (code === 0x0d) out += '\\r'
    else if (code === 0x09) out += '\\t'
    else if (code < 0x20) out += `\\u${code.toString(16).padStart(4, '0')}`
    else out += value[i]
  }
  return `${out}"`
}

/**
 * Cross-language RFC 8785-aligned canonical decimal/scientific number formatter.
 * Identical algorithm is implemented in Swift (`NativeDeltaCodec.swift`) and
 * Kotlin (`NativeDeltaCodec.kt`) so float hashes never diverge across platforms.
 */
export const formatCanonicalNumber = (value: number): string => {
  if (!Number.isFinite(value)) return 'null'
  if (Object.is(value, -0) || value === 0) return '0'
  if (Number.isInteger(value) && Math.abs(value) <= Number.MAX_SAFE_INTEGER) {
    return value.toFixed(0)
  }
  const raw = String(value).toLowerCase()
  const sign = raw.startsWith('-') ? '-' : ''
  const unsigned = sign ? raw.slice(1) : raw
  const [mantissa = '', expStr] = unsigned.split('e')
  let exp = expStr ? Number.parseInt(expStr, 10) : 0
  const dotIdx = mantissa.indexOf('.')
  let digits: string
  if (dotIdx >= 0) {
    exp -= mantissa.length - dotIdx - 1
    digits = mantissa.slice(0, dotIdx) + mantissa.slice(dotIdx + 1)
  } else {
    digits = mantissa
  }
  digits = digits.replace(/^0+/, '')
  let trimmed = digits.replace(/0+$/, '')
  exp += digits.length - trimmed.length
  if (!trimmed) return '0'

  const n = trimmed.length
  const k = exp + n
  const sciExp = k - 1
  if (sciExp >= -6 && sciExp <= 20) {
    if (k <= 0) return `${sign}0.${'0'.repeat(-k)}${trimmed}`
    if (k >= n) return `${sign}${trimmed}${'0'.repeat(k - n)}`
    return `${sign}${trimmed.slice(0, k)}.${trimmed.slice(k)}`
  }
  const head = n === 1 ? trimmed : `${trimmed[0]}.${trimmed.slice(1)}`
  return `${sign}${head}e${sciExp}`
}

export const canonicalJsonStringify = (value: unknown): string => {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return formatCanonicalNumber(value)
  if (typeof value === 'string') return escapeJsonString(value)
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJsonStringify(item)).join(',')}]`
  }
  if (isPlainObject(value)) {
    const keys = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
    const entries = keys.map((key) => `${escapeJsonString(key)}:${canonicalJsonStringify(value[key])}`)
    return `{${entries.join(',')}}`
  }
  return 'null'
}

export const sha256Hex = (input: string | Buffer): string =>
  createHash('sha256').update(input).digest('hex')

export const canonicalJsonHash = (value: unknown): string =>
  sha256Hex(canonicalJsonStringify(value))

/** Weak ETag satisfies RFC 9110 when representations vary (`patch` vs `full`) and proxies re-encode. */
export const formatDeltaEtag = (contentHash: string): string => `W/"nd1-${contentHash}"`

export const parseDeltaEtagHash = (header: string | null | undefined): string | null => {
  if (!header) return null
  let raw = header.trim()
  if (!raw) return null
  if (raw.startsWith('W/') || raw.startsWith('w/')) raw = raw.slice(2).trim()
  if (raw.startsWith('"') && raw.endsWith('"') && raw.length >= 2) {
    raw = raw.slice(1, -1)
  }
  // Strip proxy-appended encoding suffixes such as `-gzip`, `-br`, `-zstd`.
  raw = raw.replace(/-(?:gzip|br|zstd|deflate)$/i, '')
  if (!raw.startsWith('nd1-')) return null
  const hex = raw.slice(4)
  return /^[0-9a-f]{64}$/i.test(hex) ? hex.toLowerCase() : null
}

export const deepEqualJson = (left: unknown, right: unknown): boolean => {
  if (left === right) return true
  if (left === null || right === null || typeof left !== typeof right) return false
  if (typeof left === 'number' && typeof right === 'number') {
    return (left === 0 && right === 0) || Object.is(left, right)
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i += 1) {
      if (!deepEqualJson(left[i], right[i])) return false
    }
    return true
  }
  if (isPlainObject(left) && isPlainObject(right)) {
    const leftKeys = Object.keys(left).filter((k) => left[k] !== undefined)
    const rightKeys = Object.keys(right).filter((k) => right[k] !== undefined)
    if (leftKeys.length !== rightKeys.length) return false
    for (const key of leftKeys) {
      if (!Object.prototype.hasOwnProperty.call(right, key)) return false
      if (!deepEqualJson(left[key], right[key])) return false
    }
    return true
  }
  return false
}

const wrapLiteral = (value: unknown): unknown => {
  if (isPlainObject(value) && Object.prototype.hasOwnProperty.call(value, DELTA_TAG)) {
    return { [DELTA_TAG]: 'v', v: value }
  }
  return value
}

const extractKeyedMap = (
  items: unknown[],
  keyField: string,
): { order: string[]; byId: Map<string, Record<string, unknown>> } | null => {
  if (items.length === 0) return { order: [], byId: new Map() }
  const order: string[] = []
  const byId = new Map<string, Record<string, unknown>>()
  for (const item of items) {
    if (!isPlainObject(item)) return null
    const id = item[keyField]
    if (typeof id !== 'string' || id.length === 0 || byId.has(id)) return null
    order.push(id)
    byId.set(id, item)
  }
  return { order, byId }
}

const findSharedArrayKey = (
  oldItems: unknown[],
  newItems: unknown[],
): {
  keyField: string
  oldMap: { order: string[]; byId: Map<string, Record<string, unknown>> }
  newMap: { order: string[]; byId: Map<string, Record<string, unknown>> }
} | null => {
  for (const keyField of ARRAY_KEY_CANDIDATES) {
    const oldMap = extractKeyedMap(oldItems, keyField)
    if (!oldMap) continue
    const newMap = extractKeyedMap(newItems, keyField)
    if (newMap) return { keyField, oldMap, newMap }
  }
  return null
}

const arraysEqualStrings = (a: string[], b: string[]): boolean => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false
  }
  return true
}

const setOwn = (target: Record<string, unknown>, key: string, value: unknown): void => {
  if (key === '__proto__') {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  } else {
    target[key] = value
  }
}

export const diffJson = (oldVal: unknown, newVal: unknown): unknown => {
  if (deepEqualJson(oldVal, newVal)) {
    if (isPlainObject(newVal)) return { [DELTA_TAG]: 'o' }
    return { [DELTA_TAG]: 'v', v: newVal }
  }
  if (isPlainObject(oldVal) && isPlainObject(newVal)) {
    const set: Record<string, unknown> = {}
    const removed: string[] = []
    for (const key of Object.keys(oldVal)) {
      const presentInNew = Object.prototype.hasOwnProperty.call(newVal, key) && newVal[key] !== undefined
      if (oldVal[key] !== undefined && !presentInNew) {
        removed.push(key)
      }
    }
    for (const key of Object.keys(newVal)) {
      const next = newVal[key]
      if (next === undefined) continue
      if (!Object.prototype.hasOwnProperty.call(oldVal, key) || oldVal[key] === undefined) {
        setOwn(set, key, wrapLiteral(next))
      } else if (!deepEqualJson(oldVal[key], next)) {
        setOwn(set, key, diffJson(oldVal[key], next))
      }
    }
    const patch: Record<string, unknown> = { [DELTA_TAG]: 'o' }
    if (Object.keys(set).length > 0) patch.s = set
    if (removed.length > 0) patch.r = removed
    return patch
  }
  if (Array.isArray(oldVal) && Array.isArray(newVal) && (oldVal.length > 0 || newVal.length > 0)) {
    const keyed = findSharedArrayKey(oldVal, newVal)
    if (keyed) {
      const { keyField, oldMap, newMap } = keyed
      const removed: string[] = []
      const updated: Record<string, unknown> = {}
      const added: Record<string, unknown>[] = []
      const removedSet = new Set<string>()
      for (const id of oldMap.order) {
        if (!newMap.byId.has(id)) {
          removed.push(id)
          removedSet.add(id)
        }
      }
      for (const id of newMap.order) {
        const nextItem = newMap.byId.get(id)!
        const prevItem = oldMap.byId.get(id)
        if (!prevItem) {
          added.push(nextItem)
        } else if (!deepEqualJson(prevItem, nextItem)) {
          setOwn(updated, id, diffJson(prevItem, nextItem))
        }
      }
      const implicitOrder = [
        ...oldMap.order.filter((id) => !removedSet.has(id)),
        ...added.map((item) => item[keyField] as string),
      ]
      const patch: Record<string, unknown> = { [DELTA_TAG]: 'a', k: keyField }
      if (Object.keys(updated).length > 0) patch.u = updated
      if (added.length > 0) patch.a = added
      if (removed.length > 0) patch.r = removed
      if (!arraysEqualStrings(implicitOrder, newMap.order)) patch.o = newMap.order
      return patch
    }
  }
  return wrapLiteral(newVal)
}

export const applyDelta = (base: unknown, patch: unknown): unknown => {
  if (!isPlainObject(patch) || typeof patch[DELTA_TAG] !== 'string') {
    return patch
  }
  const op = patch[DELTA_TAG]
  if (op === 'v') {
    return patch.v
  }
  if (op === 'o') {
    if (!isPlainObject(base)) throw new Error('Invalid base for object delta patch')
    const out: Record<string, unknown> = {}
    for (const key of Object.keys(base)) setOwn(out, key, base[key])
    if (Array.isArray(patch.r)) {
      for (const key of patch.r) {
        if (typeof key !== 'string') throw new Error('Invalid removed key in object patch')
        delete out[key]
      }
    }
    if (patch.s !== undefined) {
      if (!isPlainObject(patch.s)) throw new Error('Invalid set map in object patch')
      for (const [key, subPatch] of Object.entries(patch.s)) {
        const existing = Object.prototype.hasOwnProperty.call(out, key) ? out[key] : undefined
        setOwn(out, key, applyDelta(existing, subPatch))
      }
    }
    return out
  }
  if (op === 'a') {
    if (!Array.isArray(base)) throw new Error('Invalid base for array delta patch')
    const keyField = typeof patch.k === 'string' && patch.k.length > 0 ? patch.k : 'id'
    const order: string[] = []
    const byId = new Map<string, Record<string, unknown>>()
    for (const item of base) {
      if (!isPlainObject(item)) throw new Error('Non-object item in keyed array base')
      const id = item[keyField]
      if (typeof id !== 'string' || id.length === 0) throw new Error(`Missing ${keyField} in array base`)
      order.push(id)
      byId.set(id, item)
    }
    const removedSet = new Set<string>()
    if (Array.isArray(patch.r)) {
      for (const id of patch.r) {
        if (typeof id !== 'string') throw new Error('Invalid removed id in array patch')
        removedSet.add(id)
        byId.delete(id)
      }
    }
    const nextOrder = order.filter((id) => !removedSet.has(id))
    if (patch.u !== undefined) {
      if (!isPlainObject(patch.u)) throw new Error('Invalid update map in array patch')
      for (const [id, itemPatch] of Object.entries(patch.u)) {
        const current = byId.get(id)
        if (!current) throw new Error(`Missing base item ${id} for array update`)
        const merged = applyDelta(current, itemPatch)
        if (!isPlainObject(merged)) throw new Error(`Array update for ${id} did not yield an object`)
        byId.set(id, merged)
      }
    }
    if (Array.isArray(patch.a)) {
      for (const addedItem of patch.a) {
        if (!isPlainObject(addedItem)) throw new Error('Invalid added item in array patch')
        const id = addedItem[keyField]
        if (typeof id !== 'string' || id.length === 0) throw new Error(`Added item missing ${keyField}`)
        if (!byId.has(id)) nextOrder.push(id)
        byId.set(id, addedItem)
      }
    }
    const finalOrder = Array.isArray(patch.o) ? patch.o : nextOrder
    const out: Record<string, unknown>[] = []
    for (const id of finalOrder) {
      if (typeof id !== 'string') throw new Error('Invalid order id in array patch')
      const item = byId.get(id)
      if (!item) throw new Error(`Order id ${id} missing after array patch`)
      out.push(item)
    }
    return out
  }
  throw new Error(`Unsupported delta operation: ${op}`)
}
