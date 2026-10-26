import { fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { withDocumentFile } from '../src/documents/source.ts'
import { DOCUMENT_STREAM_MAX_CHARACTERS } from '@nessie/schemas'

// Run with node --import tsx; outputs counts, hashes and memory only, never source values.
if (process.argv[2] !== '--reader') {
  const source = process.argv[2]
  if (!source) throw new Error('Pass a local XLSX/XLSM source path.')
  const spoolStart = performance.now()
  await withDocumentFile(createReadStream(source), 128 * 1024 * 1024, path => new Promise((resolve, reject) => {
    console.log(JSON.stringify({ sourceSpoolMs: Math.round(performance.now() - spoolStart) }))
    const child = fork(fileURLToPath(import.meta.url),
      ['--reader', path, ...(process.argv.includes('--legacy') ? ['--legacy'] : [])], {
      execArgv: ['--import', 'tsx', '--max-old-space-size=512'], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    })
    child.stdout.pipe(process.stdout)
    child.stderr.pipe(process.stderr)
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve() : reject(new Error(`Reader exited ${code}`)))
  }))
} else {
  if (process.argv.includes('--legacy')) {
    const { readOfficeFormat } = await import('../src/documents/office-format-reader.ts')
    const text = await readOfficeFormat(await readFile(process.argv[3]), 'source.xlsx',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', { allRows: true })
    console.log(JSON.stringify({ characters: text.length, peakRssKiB: process.resourceUsage().maxRSS }))
    process.exit(0)
  }
  const { readSpreadsheetSections } = await import('../src/documents/spreadsheet-sections.ts')
  const { createSectionTextWriter } = await import('../src/documents/section-text-writer.ts')
  const hash = createHash('sha256')
  const start = performance.now()
  let firstSectionMs = null
  let count = 0
  let characters = 0
  let maxBatch = 0
  let failure = null
  const writer = createSectionTextWriter(0, async batch => {
    firstSectionMs ??= Math.round(performance.now() - start)
    maxBatch = Math.max(maxBatch, batch.length)
    for (const part of batch) { count++; characters += part.end - part.start; hash.update(part.text) }
  }, DOCUMENT_STREAM_MAX_CHARACTERS)
  try { await readSpreadsheetSections(process.argv[3], writer.write); await writer.finish() }
  catch (error) { failure = error instanceof Error ? error.message : String(error) }
  console.log(JSON.stringify({ firstSectionMs, elapsedMs: Math.round(performance.now() - start), count, characters,
    maxBatch, peakRssKiB: process.resourceUsage().maxRSS, heapUsed: process.memoryUsage().heapUsed,
    sha256: hash.digest('hex'), failure }))
  if (failure) process.exitCode = 1
}
