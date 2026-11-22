import assert from 'node:assert/strict'
import test from 'node:test'
import AdmZip from 'adm-zip'
import * as XLSX from 'xlsx'
import { COMMS_CUSTOMER_IMPORT_LIMITS } from '@nessie/schemas'
import { parseCustomerImportWorkbook } from '../src/services/comms/customer-import/parser.js'
import { readCustomerImportSource } from '../src/services/comms/customer-import/source.js'

const code = (expected: string) => (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === expected

test('upload validation decodes an 8 MiB file without exhausting the regex stack', async () => {
  const bytes = Buffer.alloc(COMMS_CUSTOMER_IMPORT_LIMITS.bytes, 'a')
  const source = await readCustomerImportSource({} as never, {} as never, {
    teamId: 'unused-for-upload', destinationConfirmed: true,
    source: { kind: 'upload', filename: 'contacts.csv', contentBase64: bytes.toString('base64') },
  })
  assert.ok(source.bytes.equals(bytes))
})

const book = () => {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['名前', '', '名前'], ['Zoë, 東京', '00123', 'second'], ['line\nvalue', true, 3.5],
  ]), 'People')
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['A'], ['Other']]), 'Other')
  return workbook
}

for (const format of ['xlsx', 'xls', 'xlsm', 'xlsb', 'ods'] as const) {
  test(`bounded pinned SheetJS parses real ${format} bytes and preserves tabs, literal text and original columns`, async () => {
    const bytes = XLSX.write(book(), { type: 'buffer', bookType: format }) as Buffer
    const parsed = await parseCustomerImportWorkbook(bytes, `people.${format}`)
    assert.deepEqual(parsed.map((sheet) => sheet.name), ['People', 'Other'])
    assert.deepEqual(parsed[0]?.rows[0]?.values, ['名前', '', '名前'])
    assert.deepEqual(parsed[0]?.rows[1]?.values, ['Zoë, 東京', '00123', 'second'])
    assert.equal(parsed[0]?.rows[2]?.ordinal, 3)
  })
}

test('CSV quoted commas/newlines, UTF-8 BOM and TSV keep text literal', async () => {
  const csv = await parseCustomerImportWorkbook(Buffer.from('\uFEFF名前,ID\r\n"Zoë, 東京","00123"\r\n"line\nvalue",0009'), 'people.csv')
  assert.deepEqual(csv[0]?.rows.map((row) => row.values), [['名前', 'ID'], ['Zoë, 東京', '00123'], ['line\nvalue', '0009']])
  const tsv = await parseCustomerImportWorkbook(Buffer.from('名前\tID\n東京\t00123'), 'people.tsv')
  assert.equal(tsv[0]?.rows[1]?.values[1], '00123')
})

test('semicolon and tab CSV use quotes-aware structural detection; ambiguous separators fail explicitly', async () => {
  const csv = await parseCustomerImportWorkbook(Buffer.from('名前;Email;Note\n東京;t@example.test;"literal, comma; semicolon"'), 'locale.csv')
  assert.deepEqual(csv[0]?.rows[1]?.values, ['東京', 't@example.test', 'literal, comma; semicolon'])
  assert.equal((await parseCustomerImportWorkbook(Buffer.from('Name\tID\n東京\t00123'), 'tabs.csv'))[0]?.columns, 2)
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from('a,b;c\n1,2;3'), 'ambiguous.csv'), code('INVALID_DELIMITED_SOURCE'))
})

for (const extension of ['csv', 'tsv', 'txt']) {
  for (const endian of ['le', 'be']) {
    test(`${extension} supports BOM-declared UTF-16${endian.toUpperCase()} without encoding guesses`, async () => {
      const delimiter = extension === 'csv' ? ',' : '\t'
      const content = Buffer.from(`名前${delimiter}ID\r\n東京${delimiter}00123`, 'utf16le')
      const bytes = endian === 'le' ? Buffer.concat([Buffer.from([0xff, 0xfe]), content])
        : Buffer.concat([Buffer.from([0xfe, 0xff]), content.swap16()])
      const parsed = await parseCustomerImportWorkbook(bytes, `people.${extension}`)
      assert.deepEqual(parsed[0]?.rows[1]?.values, ['東京', '00123'])
    })
  }
}

test('malformed encoding, unterminated quoting and disguised binary inputs fail explicitly', async () => {
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from([0xff, 0x41]), 'bad.csv'), code('INVALID_ENCODING'))
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from('a,b\n"bad,b'), 'bad.csv'), code('INVALID_DELIMITED_SOURCE'))
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from('name\nAlice'), 'bad.xls'), code('INVALID_SOURCE'))
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from('name\nAlice'), 'bad.xlsx'), code('INVALID_SOURCE'))
})

test('cached formula/date literals are read; an uncached formula is retained as an issue', async () => {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([['Value', 'Date', 'Zero'], [3, new Date('2026-09-29T00:00:00Z'), 0]], { UTC: true })
  sheet.A2 = { t: 'n', v: 3, f: '1+2' }
  sheet.C2 = { t: 'n', v: 0, f: '1-1' }
  XLSX.utils.book_append_sheet(workbook, sheet, 'Data')
  const bytes = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  const parsed = await parseCustomerImportWorkbook(bytes, 'formulas.xlsx')
  assert.equal(parsed[0]?.rows[1]?.values[0], 3)
  assert.equal(parsed[0]?.rows[1]?.values[1], '2026-09-29T00:00:00.000Z')
  assert.equal(parsed[0]?.rows[1]?.values[2], 0)
  const zip = new AdmZip(bytes)
  const xml = zip.readAsText('xl/worksheets/sheet1.xml')
  zip.updateFile('xl/worksheets/sheet1.xml', Buffer.from(xml.replace('<f>1+2</f><v>3</v>', '<f>1+2</f>')))
  const uncached = await parseCustomerImportWorkbook(zip.toBuffer(), 'formulas.xlsx')
  assert.deepEqual(uncached[0]?.rows[1]?.issues, [{ column: 0, code: 'UNCACHED_FORMULA' }])
  assert.equal(uncached[0]?.rows[1]?.values[2], 0)
})

test('empty string formula caches are verified structurally; absent caches never fabricate an empty value', async () => {
  const workbook = XLSX.utils.book_new()
  const sheet = XLSX.utils.aoa_to_sheet([['Formula'], ['cached']])
  sheet.A2 = { t: 's', v: '', f: 'IF(TRUE,"","")' }
  XLSX.utils.book_append_sheet(workbook, sheet, 'Strings')
  const raw = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  const zip = new AdmZip(raw)
  const xml = zip.readAsText('xl/worksheets/sheet1.xml')
  assert.match(xml, /<v><\/v>/)
  const cached = await parseCustomerImportWorkbook(raw, 'empty-cache.xlsx')
  assert.equal(cached[0]?.rows[1]?.values[0], ''); assert.deepEqual(cached[0]?.rows[1]?.issues, [])
  zip.updateFile('xl/worksheets/sheet1.xml', Buffer.from(xml.replace('<v></v>', '')))
  const missing = await parseCustomerImportWorkbook(zip.toBuffer(), 'missing-cache.xlsx')
  assert.equal(missing[0]?.rows[1]?.values[0], null)
  assert.deepEqual(missing[0]?.rows[1]?.issues, [{ column: 0, code: 'UNCACHED_FORMULA' }])
})

test('empty formula cache proof respects spreadsheet namespaces rather than XML tag prefixes', async () => {
  const workbook = XLSX.utils.book_new(), sheet = XLSX.utils.aoa_to_sheet([['Formula'], ['']])
  sheet.A2 = { t: 's', v: '', f: 'IF(TRUE,"","")' }
  XLSX.utils.book_append_sheet(workbook, sheet, 'Strings')
  const zip = new AdmZip(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer)
  const path = 'xl/worksheets/sheet1.xml', xml = zip.readAsText(path)
  zip.updateFile(path, Buffer.from(xml.replace('<v></v>', '<x:v xmlns:x="urn:unrelated"></x:v>')))
  const foreign = await parseCustomerImportWorkbook(zip.toBuffer(), 'foreign-namespace.xlsx')
  assert.equal(foreign[0]?.rows[1]?.values[0], null)
  assert.deepEqual(foreign[0]?.rows[1]?.issues, [{ column: 0, code: 'UNCACHED_FORMULA' }])
  zip.updateFile(path, Buffer.from(xml.replace('<v></v>',
    '<x:v xmlns:x="http://schemas.openxmlformats.org/spreadsheetml/2006/main"></x:v>')))
  const genuine = await parseCustomerImportWorkbook(zip.toBuffer(), 'prefixed-cache.xlsx')
  assert.equal(genuine[0]?.rows[1]?.values[0], '')
  assert.deepEqual(genuine[0]?.rows[1]?.issues, [])
})

test('encrypted ZIP flags and ZIP64 extra fields are refused before the workbook reader', async () => {
  const raw = XLSX.write(book(), { type: 'buffer', bookType: 'xlsx' }) as Buffer
  const encrypted = Buffer.from(raw), central = encrypted.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  encrypted.writeUInt16LE(encrypted.readUInt16LE(central + 8) | 1, central + 8)
  await assert.rejects(parseCustomerImportWorkbook(encrypted, 'encrypted.xlsx'), code('ENCRYPTED_SOURCE'))
  const zip = new AdmZip()
  zip.addFile('entry', Buffer.from('small'))
  const entry = zip.getEntry('entry')!
  entry.extra = Buffer.from([1, 0, 8, 0, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0, 0])
  await assert.rejects(parseCustomerImportWorkbook(zip.toBuffer(), 'zip64.xlsx'), code('ARCHIVE_LIMIT'))
})

test('duplicate ZIP entry names cannot provide conflicting structural formula cache proof', async () => {
  const zip = new AdmZip()
  zip.addFile('a', Buffer.from('first')); zip.addFile('b', Buffer.from('second'))
  const bytes = zip.toBuffer(), first = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  const second = first + 46 + bytes.readUInt16LE(first + 28) + bytes.readUInt16LE(first + 30)
    + bytes.readUInt16LE(first + 32)
  const local = bytes.readUInt32LE(second + 42)
  bytes[second + 46] = 97; bytes[local + 30] = 97
  await assert.rejects(parseCustomerImportWorkbook(bytes, 'ambiguous.xlsx'), code('INVALID_ARCHIVE'))
})

test('a timed-out parser releases its local permit before the next request', async () => {
  const mutable = COMMS_CUSTOMER_IMPORT_LIMITS as unknown as { parserTimeoutMs: number }
  const original = mutable.parserTimeoutMs
  try {
    mutable.parserTimeoutMs = 1
    await assert.rejects(parseCustomerImportWorkbook(Buffer.from('Name\nA'), 'deadline.csv'), code('PARSER_TIMEOUT'))
  } finally { mutable.parserTimeoutMs = original }
  assert.equal((await parseCustomerImportWorkbook(Buffer.from('Name\nB'), 'after-deadline.csv'))[0]?.rows[1]?.values[0], 'B')
})

test('input, cell, table and sheet budgets reject rather than truncate', async () => {
  await assert.rejects(parseCustomerImportWorkbook(Buffer.alloc(COMMS_CUSTOMER_IMPORT_LIMITS.bytes + 1), 'large.csv'), code('INPUT_TOO_LARGE'))
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from('name\n' + 'x'.repeat(4001)), 'large.csv'), code('CELL_LIMIT'))
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from(Array.from({ length: 101 }, () => 'a').join(',')), 'wide.csv'), code('TABLE_LIMIT'))
  const workbook = XLSX.utils.book_new()
  for (let i = 0; i < 21; i++) XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([['a']]), `Sheet${i}`)
  await assert.rejects(parseCustomerImportWorkbook(XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }) as Buffer, 'many.xlsx'), code('SHEET_LIMIT'))
})

test('forged ZIP expansion metadata cannot evade measured native inflation cap', async () => {
  const zip = new AdmZip()
  zip.addFile('bomb', Buffer.alloc(COMMS_CUSTOMER_IMPORT_LIMITS.expandedBytes + 1, 65))
  const bytes = zip.toBuffer()
  const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  assert.ok(central > 0)
  bytes.writeUInt32LE(1, central + 24)
  bytes.writeUInt32LE(1, 22)
  await assert.rejects(parseCustomerImportWorkbook(bytes, 'forged.xlsx'), code('ARCHIVE_LIMIT'))
})

test('ZIP descriptor flags cannot hide oversized local sizes from the workbook reader', async () => {
  const bytes = XLSX.write(book(), { type: 'buffer', bookType: 'xlsx' }) as Buffer
  const central = bytes.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
  const local = bytes.readUInt32LE(central + 42)
  bytes.writeUInt16LE(bytes.readUInt16LE(central + 8) | 8, central + 8)
  bytes.writeUInt16LE(bytes.readUInt16LE(local + 6) | 8, local + 6)
  bytes.writeUInt32LE(1024 * 1024 * 1024, local + 22)
  await assert.rejects(parseCustomerImportWorkbook(bytes, 'descriptor.xlsx'), code('INVALID_ARCHIVE'))
})

test('only two parser workers are admitted and permits release after success and failure', async () => {
  const first = parseCustomerImportWorkbook(Buffer.from('name\nA'), 'first.csv')
  const second = parseCustomerImportWorkbook(Buffer.from('bad'), 'second.xlsx')
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from('name\nC'), 'busy.csv'), code('PARSER_BUSY'))
  await Promise.allSettled([first, second])
  assert.equal((await parseCustomerImportWorkbook(Buffer.from('name\nD'), 'after.csv'))[0]?.rows[1]?.values[0], 'D')
})

// LinkedIn's own export: a preamble of notes above the heading, in an archive of CSV tables.
const CONNECTIONS = ['Notes:', '"When exporting your connection data, you may notice that some of the email addresses are missing."', '',
  'First Name,Last Name,URL,Email Address,Company,Position,Connected On',
  'Jana,Nováková,https://www.linkedin.com/in/jana,jana@example.test,"Acme, s.r.o.",CTO,02 Jan 2024',
  '太郎,山田,https://www.linkedin.com/in/taro,,例の会社,営業部長,04 Mar 2024'].join('\n')

test('an export archive is read as its connections table, or as the only CSV table it holds', async () => {
  const archive = (files: Record<string, string>) => {
    const zip = new AdmZip()
    for (const [name, text] of Object.entries(files)) zip.addFile(name, Buffer.from(text))
    return zip.toBuffer()
  }
  const whole = await parseCustomerImportWorkbook(archive({ 'messages.csv': 'FROM,TO\nA,B', 'Connections.csv': CONNECTIONS,
    '__MACOSX/._Connections.csv': 'resource fork', 'Profile.csv': 'First Name\nOndrej' }), 'Basic_LinkedInDataExport_10-13-2026.zip')
  assert.equal(whole.length, 1)
  assert.deepEqual(whole[0]!.rows.map((row) => row.ordinal), [1, 2, 3, 4, 5, 6])
  assert.deepEqual(whole[0]!.rows[3]!.values, ['First Name', 'Last Name', 'URL', 'Email Address', 'Company', 'Position', 'Connected On'])
  assert.deepEqual(whole[0]!.rows[4]!.values.slice(0, 5), ['Jana', 'Nováková', 'https://www.linkedin.com/in/jana', 'jana@example.test', 'Acme, s.r.o.'])
  assert.deepEqual(whole[0]!.rows[5]!.values.slice(0, 2), ['太郎', '山田'])
  // The same table on its own, as a person who unpacked the archive would choose it.
  assert.deepEqual(await parseCustomerImportWorkbook(Buffer.from(CONNECTIONS), 'Connections.csv'), whole)

  const single = await parseCustomerImportWorkbook(archive({ 'export/people.CSV': 'Name;Email\nMarek;marek@example.test', '.hidden.csv': 'x' }), 'people.zip')
  assert.deepEqual(single[0]!.rows[1]!.values, ['Marek', 'marek@example.test'])

  // An archive with several tables and none named, with no table, or that is no archive, is refused whole.
  await assert.rejects(parseCustomerImportWorkbook(archive({ 'a.csv': 'Name\nA', 'b.csv': 'Name\nB' }), 'two.zip'), code('ARCHIVE_TABLE'))
  await assert.rejects(parseCustomerImportWorkbook(archive({ 'x/Connections.csv': 'Name\nA', 'y/connections.csv': 'Name\nB' }), 'twice.zip'),
    code('ARCHIVE_TABLE'))
  await assert.rejects(parseCustomerImportWorkbook(archive({ 'readme.txt': 'hello' }), 'none.zip'), code('ARCHIVE_TABLE'))
  await assert.rejects(parseCustomerImportWorkbook(archive({ 'Connections.csv': '' }), 'empty.zip'), code('EMPTY_SOURCE'))
  await assert.rejects(parseCustomerImportWorkbook(Buffer.from('Name\nA'), 'renamed.zip'), code('INVALID_SOURCE'))
  const big = new AdmZip()
  big.addFile('Connections.csv', Buffer.alloc(COMMS_CUSTOMER_IMPORT_LIMITS.bytes + 1, 65))
  await assert.rejects(parseCustomerImportWorkbook(big.toBuffer(), 'big.zip'), code('INPUT_TOO_LARGE'))
})
