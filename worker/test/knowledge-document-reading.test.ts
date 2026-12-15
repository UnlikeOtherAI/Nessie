import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import { readFile } from 'node:fs/promises'
import type { FileService } from '@nessie/runtime'
import { buildPdf } from './pdf-fixture.js'
import { runKbPageReadTool } from '../src/run/pa-tools/knowledge.js'
import { buildFakePrisma, buildPageRow, buildSpaceRow, makeContext } from '../src/run/pa-tools/knowledge-fixture.js'

test('kb_page_read opens an admitted PDF or Word file directly, without asking for another tool', async () => {
  const docx = await readFile(new URL('./fixtures/documents/sample.docx', import.meta.url))
  for (const [filename, mime, bytes, expected] of [
    ['brief.pdf', 'application/pdf', buildPdf(['Report from the uploaded PDF']), 'Report from the uploaded PDF'],
    ['brief.docx', 'application/octet-stream', docx, 'Table value 42'],
  ] as const) {
    const attachment = { filename, mime, organizationId: 'org-1' }
    const prisma = buildFakePrisma({
      attachment, page: buildPageRow({ kind: 'file', attachmentId: 'attachment-1', body: null }),
      space: buildSpaceRow({ visibility: 'organization' }),
      agentBindings: [{ channelId: 'channel-1', channel: { teamId: 'team-1', projectId: 'project-1' } }],
    })
    const result = await runKbPageReadTool(makeContext(prisma), { pageId: 'page-1' }, {
      files: { openStream: async () => ({ attachment, stream: Readable.from([bytes]) }) } as unknown as FileService,
    })
    assert.ok(result.outputPreview.includes(expected), result.outputPreview)
    assert.doesNotMatch(result.outputPreview, /No extracted text|file-specific tool/)
  }
})
