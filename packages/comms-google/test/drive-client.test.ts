import assert from 'node:assert/strict'
import test from 'node:test'

import {
  appendGoogleDocText,
  appendSheetRows,
  createGoogleDoc,
  describeSpreadsheet,
  downloadDriveFile,
  driveSearchQuery,
  exportDriveFileText,
  GmailApiError,
  getDriveFile,
  googleFileIdFrom,
  GoogleResponseTooLargeError,
  readGoogleDoc,
  readGooglePresentation,
  readSheetRange,
  searchDriveFiles,
  updateSheetRange,
  type FetchLike,
  type FetchResponse,
} from '../src/index.js'

/**
 * The Drive, Docs, Sheets and Slides clients against the response shapes
 * Google documents for each method. Nothing here reaches Google.
 */

type Recorded = { body?: string; headers?: Record<string, string>; method?: string; url: string }

const json = (value: unknown, status = 200): FetchResponse => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => value,
  text: async () => JSON.stringify(value),
})

const recording = (responses: FetchResponse[]) => {
  const calls: Recorded[] = []
  const fetchImpl: FetchLike = async (url, init) => {
    calls.push({ body: init?.body, headers: init?.headers, method: init?.method, url })
    const next = responses.shift()
    if (!next) throw new Error('unexpected request')
    return next
  }
  return { calls, fetchImpl }
}

/** A streamed body in fixed chunks, recording whether the reader was cancelled. */
const streamed = (chunks: string[], headers: Record<string, string> = {}) => {
  const state = { cancelled: false }
  const queue = chunks.map((chunk) => Buffer.from(chunk))
  const response: FetchResponse = {
    ok: true,
    status: 200,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    body: {
      getReader: () => ({
        cancel: async () => { state.cancelled = true },
        read: async () => {
          const value = queue.shift()
          return value ? { done: false, value: new Uint8Array(value) } : { done: true }
        },
      }),
    },
    json: async () => { throw new Error('not json') },
    text: async () => { throw new Error('streamed') },
  }
  return { response, state }
}

test('a Drive search is built from typed fields, quoted, and never lists the bin', () => {
  assert.equal(
    driveSearchQuery({ text: "Ondrej's \\plan", kind: 'spreadsheet', folderId: 'folder-1', pageSize: 10 }),
    "trashed = false and fullText contains 'Ondrej\\'s \\\\plan' and "
      + "mimeType = 'application/vnd.google-apps.spreadsheet' and 'folder-1' in parents",
  )
  assert.equal(driveSearchQuery({ pageSize: 10 }), 'trashed = false')
})

test('searches every drive the person can open and keeps relevance order for full-text', async () => {
  const { calls, fetchImpl } = recording([json({
    files: [{
      id: '1AbCdEfGhIjK', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-11-01T09:00:00.000Z',
      name: 'Q3 plan', owners: [{ displayName: 'Alex Example', emailAddress: 'alex@example.com' }],
      webViewLink: 'https://docs.google.com/document/d/1AbCdEfGhIjK/edit',
    }, { name: 'no id' }],
    incompleteSearch: true,
    nextPageToken: 'page-2',
  })])

  const result = await searchDriveFiles(fetchImpl, 'token', { pageSize: 5, text: 'plan' })

  const url = new URL(calls[0]!.url)
  assert.equal(url.origin + url.pathname, 'https://www.googleapis.com/drive/v3/files')
  assert.equal(url.searchParams.get('corpora'), 'allDrives')
  assert.equal(url.searchParams.get('includeItemsFromAllDrives'), 'true')
  assert.equal(url.searchParams.get('orderBy'), null)
  assert.equal(calls[0]!.headers?.authorization, 'Bearer token')
  assert.deepEqual(result, {
    files: [{
      id: '1AbCdEfGhIjK', mimeType: 'application/vnd.google-apps.document', modifiedTime: '2026-11-01T09:00:00.000Z',
      name: 'Q3 plan', owners: ['Alex Example <alex@example.com>'],
      webViewLink: 'https://docs.google.com/document/d/1AbCdEfGhIjK/edit',
    }],
    incomplete: true,
    nextPageToken: 'page-2',
  })
})

test("reads a file's details, including whether it may be downloaded", async () => {
  const { fetchImpl } = recording([json({
    capabilities: { canDownload: false }, createdTime: '2026-10-01T09:00:00.000Z', id: 'file-123456',
    lastModifyingUser: { displayName: 'Jana' }, mimeType: 'application/pdf', name: 'Contract.pdf',
    parents: ['folder-1'], shared: true, size: '20480',
  })])

  const file = await getDriveFile(fetchImpl, 'token', 'file-123456')

  assert.equal(file.sizeBytes, 20480)
  assert.equal(file.canDownload, false)
  assert.equal(file.lastModifiedBy, 'Jana')
  assert.deepEqual(file.parents, ['folder-1'])
})

test('an export is stopped at its bound and says it was cut', async () => {
  const { response, state } = streamed(['abcdef', 'ghijkl', 'mnop'])
  const { calls, fetchImpl } = recording([response])

  const result = await exportDriveFileText(fetchImpl, 'token', { exportMime: 'text/csv', fileId: 'sheet-123456', maxBytes: 8 })

  assert.equal(result.bytes.toString(), 'abcdefgh')
  assert.equal(result.truncated, true)
  assert.equal(state.cancelled, true)
  assert.equal(new URL(calls[0]!.url).searchParams.get('mimeType'), 'text/csv')
})

test('a file kept whole is refused when it is larger than the bound', async () => {
  const declared = streamed(['x'], { 'content-length': '99' })
  await assert.rejects(
    downloadDriveFile(recording([declared.response]).fetchImpl, 'token', { fileId: 'f-1234567890', maxBytes: 10, overflow: 'refuse' }),
    GoogleResponseTooLargeError,
  )
  const undeclared = streamed(['123456', '789012'])
  await assert.rejects(
    downloadDriveFile(recording([undeclared.response]).fetchImpl, 'token', { fileId: 'f-1234567890', maxBytes: 10, overflow: 'refuse' }),
    GoogleResponseTooLargeError,
  )
  assert.equal(undeclared.state.cancelled, true)
})

test('a missing Drive scope is classified from Google’s machine reason', async () => {
  const { fetchImpl } = recording([json({
    error: { code: 403, errors: [{ reason: 'insufficientPermissions' }], message: 'Insufficient Permission' },
  }, 403)])
  await assert.rejects(searchDriveFiles(fetchImpl, 'token', { pageSize: 5 }), (error: unknown) =>
    error instanceof GmailApiError && error.scopeMissing && !error.retryable)
})

test('reads a document’s paragraphs and table cells as text', async () => {
  const { calls, fetchImpl } = recording([json({
    body: { content: [
      { paragraph: { elements: [{ textRun: { content: 'Proposal\n' } }] } },
      { table: { tableRows: [{ tableCells: [
        { content: [{ paragraph: { elements: [{ textRun: { content: 'Item\n' } }] } }] },
        { content: [{ paragraph: { elements: [{ textRun: { content: 'Price\n' } }] } }] },
      ] }] } },
      { sectionBreak: {} },
    ] },
    documentId: 'doc-1234567890',
    revisionId: 'rev-1',
    title: 'Proposal',
  })])

  const document = await readGoogleDoc(fetchImpl, 'token', 'doc-1234567890')

  assert.equal(document.text, 'Proposal\nItem\tPrice\n')
  assert.equal(document.title, 'Proposal')
  assert.match(new URL(calls[0]!.url).searchParams.get('fields') ?? '', /textRun\/content/)
})

test('creates a document, then writes its text at the start of the body', async () => {
  const { calls, fetchImpl } = recording([json({ documentId: 'new-doc-123456', title: 'Notes' }), json({ replies: [{}] })])

  const created = await createGoogleDoc(fetchImpl, 'token', { text: 'First line', title: 'Notes' })

  assert.equal(created.url, 'https://docs.google.com/document/d/new-doc-123456/edit')
  assert.equal(calls[0]!.url, 'https://docs.googleapis.com/v1/documents')
  assert.deepEqual(JSON.parse(calls[0]!.body ?? ''), { title: 'Notes' })
  assert.equal(calls[1]!.url, 'https://docs.googleapis.com/v1/documents/new-doc-123456:batchUpdate')
  assert.deepEqual(JSON.parse(calls[1]!.body ?? ''), {
    requests: [{ insertText: { location: { index: 1 }, text: 'First line' } }],
  })
})

test('appends text on a new line after the end of the body', async () => {
  const { calls, fetchImpl } = recording([json({ replies: [{}] })])

  await appendGoogleDocText(fetchImpl, 'token', { documentId: 'doc-1234567890', text: 'Next steps' })

  assert.equal(calls[0]!.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0]!.body ?? ''), {
    requests: [{ insertText: { endOfSegmentLocation: {}, text: '\nNext steps' } }],
  })
})

test('lists a spreadsheet’s tabs and reads a range as the sheet shows it', async () => {
  const { calls, fetchImpl } = recording([
    json({ properties: { title: 'Pipeline' }, sheets: [{ properties: { gridProperties: { columnCount: 8, rowCount: 120 }, index: 0, sheetId: 0, title: 'Leads' } }] }),
    json({ majorDimension: 'ROWS', range: 'Leads!A1:C3', values: [['Name', 'Value'], ['Acme', 1200, true]] }),
  ])

  assert.deepEqual(await describeSpreadsheet(fetchImpl, 'token', 'sheet-123456'), {
    spreadsheetId: 'sheet-123456', tabs: [{ columns: 8, rows: 120, sheetId: 0, title: 'Leads' }], title: 'Pipeline',
  })
  assert.deepEqual(await readSheetRange(fetchImpl, 'token', { range: 'Leads!A1:C3', spreadsheetId: 'sheet-123456' }), {
    range: 'Leads!A1:C3', rows: [['Name', 'Value'], ['Acme', 1200, true]],
  })
  assert.equal(new URL(calls[1]!.url).pathname, '/v4/spreadsheets/sheet-123456/values/Leads!A1%3AC3')
})

test('appends rows and replaces a range as the person would type them', async () => {
  const { calls, fetchImpl } = recording([
    json({ updates: { updatedCells: 2, updatedRange: 'Leads!A121:B121', updatedRows: 1 } }),
    json({ updatedCells: 2, updatedRange: 'Leads!B2:C2', updatedRows: 1 }),
  ])

  assert.deepEqual(
    await appendSheetRows(fetchImpl, 'token', { range: 'Leads!A:B', rows: [['Globex', '=B2*2']], spreadsheetId: 'sheet-123456' }),
    { updatedCells: 2, updatedRange: 'Leads!A121:B121', updatedRows: 1 },
  )
  const append = new URL(calls[0]!.url)
  assert.equal(append.pathname, '/v4/spreadsheets/sheet-123456/values/Leads!A%3AB:append')
  assert.equal(append.searchParams.get('valueInputOption'), 'USER_ENTERED')
  assert.equal(append.searchParams.get('insertDataOption'), 'INSERT_ROWS')
  assert.deepEqual(JSON.parse(calls[0]!.body ?? ''), { majorDimension: 'ROWS', values: [['Globex', '=B2*2']] })

  await updateSheetRange(fetchImpl, 'token', { range: 'Leads!B2:C2', rows: [[1300, 'won']], spreadsheetId: 'sheet-123456' })
  assert.equal(calls[1]!.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1]!.body ?? ''), { majorDimension: 'ROWS', range: 'Leads!B2:C2', values: [[1300, 'won']] })
})

test('reads each slide’s text and only its speaker notes from the notes page', async () => {
  const { fetchImpl } = recording([json({
    presentationId: 'deck-1234567890',
    slides: [{
      pageElements: [
        { shape: { text: { textElements: [{ textRun: { content: 'Roadmap\n' } }] } } },
        { elementGroup: { children: [{ shape: { text: { textElements: [{ textRun: { content: 'Q1: launch' } }] } } }] } },
        { table: { tableRows: [{ tableCells: [{ text: { textElements: [{ textRun: { content: 'Owner' } }] } }, {}] }] } },
      ],
      slideProperties: { notesPage: {
        notesProperties: { speakerNotesObjectId: 'notes-1' },
        pageElements: [
          { objectId: 'thumbnail', shape: { text: { textElements: [{ textRun: { content: 'not notes' } }] } } },
          { objectId: 'notes-1', shape: { text: { textElements: [{ textRun: { content: 'Mention the hire.' } }] } } },
        ],
      } },
    }],
    title: 'Roadmap 2027',
  })])

  const deck = await readGooglePresentation(fetchImpl, 'token', 'deck-1234567890')

  assert.equal(deck.slideCount, 1)
  assert.equal(deck.text, 'Slide 1\nRoadmap\nQ1: launch\nOwner\t\nSpeaker notes: Mention the hire.')
})

test('takes a file id from the id itself or a Google link, and nothing else', () => {
  assert.equal(googleFileIdFrom('1AbCdEfGhIjKlMnOp'), '1AbCdEfGhIjKlMnOp')
  assert.equal(googleFileIdFrom('https://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit#heading=h.1'), '1AbCdEfGhIjKlMnOp')
  assert.equal(googleFileIdFrom('https://docs.google.com/spreadsheets/u/1/d/1AbCdEfGhIjKlMnOp/edit?gid=0'), '1AbCdEfGhIjKlMnOp')
  assert.equal(googleFileIdFrom('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOp'), '1AbCdEfGhIjKlMnOp')
  assert.equal(googleFileIdFrom('https://evil.example/document/d/1AbCdEfGhIjKlMnOp/edit'), null)
  assert.equal(googleFileIdFrom('http://docs.google.com/document/d/1AbCdEfGhIjKlMnOp/edit'), null)
  assert.equal(googleFileIdFrom('the quarterly plan'), null)
})
