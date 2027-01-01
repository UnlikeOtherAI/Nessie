import { isIPv6 } from 'node:net'
import { gzipSync } from 'node:zlib'

/**
 * A small city database in the real MMDB format, so the suites read places
 * through the same reader and the same file shape as production
 * (docs/standards/public-form-location.md), without the 59 MB download.
 */

type Value = string | number | Value[] | { [key: string]: Value }

const head = (type: number, size: number): Buffer => {
  const long = size >= 29
  const first = ((type > 7 ? 0 : type) << 5) | (long ? 29 : size)
  return Buffer.from([first, ...(type > 7 ? [type - 7] : []), ...(long ? [size - 29] : [])])
}

const encode = (value: Value): Buffer => {
  if (typeof value === 'string') {
    const text = Buffer.from(value, 'utf8')
    return Buffer.concat([head(2, text.length), text])
  }
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) {
      const double = Buffer.alloc(8)
      double.writeDoubleBE(value)
      return Buffer.concat([head(3, 8), double])
    }
    const whole = Buffer.alloc(4)
    whole.writeUInt32BE(value)
    return Buffer.concat([head(6, 4), whole])
  }
  if (Array.isArray(value)) return Buffer.concat([head(11, value.length), ...value.map(encode)])
  const entries = Object.entries(value)
  return Buffer.concat([head(7, entries.length), ...entries.flatMap(([key, entry]) => [encode(key), encode(entry)])])
}

/** An address as the database's IPv6 tree holds it: IPv4 sits under ::/96. */
const bitsOf = (ip: string): string => {
  if (!isIPv6(ip)) return '0'.repeat(96) + ip.split('.').map((part) => Number(part).toString(2).padStart(8, '0')).join('')
  const [left = '', right = ''] = ip.split('::')
  const groups = (side: string) => (side ? side.split(':') : [])
  const gap = 8 - groups(left).length - groups(right).length
  return [...groups(left), ...Array<string>(gap).fill('0'), ...groups(right)]
    .map((group) => parseInt(group, 16).toString(2).padStart(16, '0')).join('')
}

/** The gzipped file DB-IP would serve, holding each address as a record of its own. */
export const cityEdition = (records: Record<string, Value>, databaseType = 'DBIP-City-Lite'): Buffer => {
  const nodes: Array<[number | null, number | null]> = [[null, null]]
  const leaves: Array<{ bit: 0 | 1; node: number; offset: number }> = []
  const data: Buffer[] = []
  let offset = 0
  for (const [ip, record] of Object.entries(records)) {
    const bits = bitsOf(ip)
    let node = 0
    for (const char of bits.slice(0, -1)) {
      const bit = char === '1' ? 1 : 0
      let next = nodes[node]![bit]
      if (next === null) {
        next = nodes.push([null, null]) - 1
        nodes[node]![bit] = next
      }
      node = next
    }
    leaves.push({ bit: bits.endsWith('1') ? 1 : 0, node, offset })
    const encoded = encode(record)
    data.push(encoded)
    offset += encoded.length
  }
  for (const leaf of leaves) nodes[leaf.node]![leaf.bit] = nodes.length + 16 + leaf.offset
  const tree = Buffer.alloc(nodes.length * 6)
  nodes.forEach((pair, index) => pair.forEach((record, side) =>
    tree.writeUIntBE(record ?? nodes.length, index * 6 + side * 3, 3)))
  const metadata = encode({
    binary_format_major_version: 2, binary_format_minor_version: 0, build_epoch: 1_798_761_600,
    database_type: databaseType, description: { en: 'Test cities' }, ip_version: 6, languages: ['en'],
    node_count: nodes.length, record_size: 24,
  })
  return gzipSync(Buffer.concat([tree, Buffer.alloc(16), ...data,
    Buffer.from('abcdef', 'hex'), Buffer.from('MaxMind.com', 'latin1'), metadata]))
}

const place = (city: string, region: string, country: string) => ({
  city: { names: { en: city } },
  country: { iso_code: country, names: { en: country } },
  location: { latitude: 49.1952, longitude: 16.608 },
  subdivisions: [{ names: { en: region } }],
})

export const CITY_RECORDS = {
  '2a00:1028:83a0::1': place('Brno (Brno-střed)', 'South Moravian', 'CZ'),
  '81.2.69.142': place('London', 'England', 'GB'),
  '90.63.0.1': place('Seoul (Eulji-ro (2-ga))', 'Seoul', 'KR'),
}
