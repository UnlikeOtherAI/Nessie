// Customers' files for the Clients browser suites: the attachment entries a
// message carries once Nessie keeps its files, the bytes the ordinary
// attachment routes serve for them, and the upload route the reply card's
// paperclip uses (docs/standards/clients-meta-channels.md → "Files").
import { crc32, deflateSync } from 'node:zlib'

export const fileIds = {
  cover: 'a1000000-0000-4000-8000-000000000001',
  shelf: 'a1000000-0000-4000-8000-000000000002',
  receipt: 'a1000000-0000-4000-8000-000000000003',
  voice: 'a1000000-0000-4000-8000-000000000004',
  upload: 'a1000000-0000-4000-8000-000000000005',
  message: 'b0000000-0000-4000-8000-000000000010',
}

const chunk = (type, data) => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body) >>> 0)
  return Buffer.concat([length, body, crc])
}

/** A real PNG of one colour with a diagonal band, so a preview reads as a picture. */
export const pngOf = (width, height, [red, green, blue]) => {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const rows = []
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3)
    for (let x = 0; x < width; x += 1) {
      const band = Math.abs(x / width - y / height) < 0.08
      row.set(band ? [250, 250, 245] : [red, green, blue], 1 + x * 3)
    }
    rows.push(row)
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(rows))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n')

const BYTES = new Map([
  [fileIds.cover, { body: pngOf(480, 640, [46, 94, 140]), type: 'image/png' }],
  [fileIds.shelf, { body: pngOf(640, 420, [150, 84, 52]), type: 'image/png' }],
  [fileIds.receipt, { body: PDF, type: 'application/pdf' }],
])

const stored = (kind, id, name, contentType, sizeBytes, geometry = {}) => ({
  kind, id, name, contentType, sizeBytes: String(sizeBytes),
  downloadUrl: `/api/attachments/${id}`,
  thumbnailUrl: contentType.startsWith('image/') ? `/api/attachments/${id}/thumbnail` : null,
  width: geometry.width ?? null, height: geometry.height ?? null, fetch: null,
})

/** A customer's message with two photos, a receipt and a file Nessie could not fetch. */
export const filesMessageAttachments = () => [
  stored('image', fileIds.cover, 'quiet-tide-cover.png', 'image/png', 48_213, { width: 480, height: 640 }),
  stored('image', fileIds.shelf, 'shelf.png', 'image/png', 61_907, { width: 640, height: 420 }),
  stored('file', fileIds.receipt, 'Order 1182 receipt — Harbour Books.pdf', 'application/pdf', 182_340),
  {
    kind: 'file', id: null, name: null, contentType: null, sizeBytes: null, downloadUrl: null,
    thumbnailUrl: null, width: null, height: null, fetch: 'failed',
  },
]

export const createFileState = () => {
  const uploads = []
  const retried = []
  return { uploads, retried }
}

/**
 * The attachment and upload routes, answered from the fixture; null for a
 * request they do not own. The retry route marks the failed entry pending, as
 * the API does.
 */
export const respondFiles = ({ method, pathname, request, route, state, meta }) => {
  const file = pathname.match(/^\/api\/attachments\/([^/]+)(\/thumbnail)?$/)
  if (file && method === 'GET') {
    const bytes = BYTES.get(file[1])
    if (!bytes) return route.fulfill({ status: 404, body: '' })
    return route.fulfill({ body: bytes.body, contentType: bytes.type, status: 200 })
  }
  if (file && method === 'DELETE') return route.fulfill({ status: 204, body: '' })
  if (pathname === '/api/uploads' && method === 'POST') {
    state.uploads.push(request.headers()['content-type'] ?? '')
    return route.fulfill({
      body: JSON.stringify({ data: {
        id: fileIds.upload, organizationId: '11111111-1111-4111-8111-111111111111', kind: 'file',
        mime: 'application/pdf', filename: 'opening-hours.pdf', sizeBytes: '20480', hasThumbnail: false,
        createdAt: '2026-09-28T10:30:00.000Z',
      } }),
      contentType: 'application/json',
      status: 201,
    })
  }
  const retry = pathname.match(/^\/api\/comms\/messages\/([^/]+)\/attachments\/retry$/)
  if (retry && method === 'POST') {
    state.retried.push(retry[1])
    meta.markFilesPending(retry[1])
    return route.fulfill({
      body: JSON.stringify({ data: { retried: 1 } }), contentType: 'application/json', status: 200,
    })
  }
  return null
}
