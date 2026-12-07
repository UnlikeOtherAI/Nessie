import { createRequire } from 'node:module'
import { extname } from 'node:path'
import { Worker } from 'node:worker_threads'
import { COMMS_CUSTOMER_IMPORT_LIMITS } from '@nessie/schemas'
import { z } from 'zod'
import { CustomerImportError } from './errors.js'
import { customerImportParserWorker } from './parser-worker.js'

const Cell = z.union([z.string().max(COMMS_CUSTOMER_IMPORT_LIMITS.cellCharacters),
  z.number().finite(), z.boolean(), z.null()])
export const CustomerImportWorkbookSchema = z.array(z.object({
  name: z.string().min(1).max(255), columns: z.number().int().min(0).max(COMMS_CUSTOMER_IMPORT_LIMITS.columns),
  rows: z.array(z.object({ ordinal: z.number().int().min(1),
    values: z.array(Cell).max(COMMS_CUSTOMER_IMPORT_LIMITS.columns),
    issues: z.array(z.object({ column: z.number().int(), code: z.enum(['UNCACHED_FORMULA', 'CELL_ERROR']) })) })),
})).max(COMMS_CUSTOMER_IMPORT_LIMITS.sheets)
export type CustomerImportWorkbook = z.infer<typeof CustomerImportWorkbookSchema>
export type CustomerImportSourceRow = CustomerImportWorkbook[number]['rows'][number]
/** `zip` is an export archive of CSV tables, as LinkedIn hands a person their connections. */
const extensions = new Set(['xlsx', 'xls', 'xlsm', 'xlsb', 'ods', 'csv', 'tsv', 'txt', 'zip'])
// eslint-disable-next-line no-restricted-syntax -- Local worker permits are not durable authority.
let activeParsers = 0

/** Parser isolation bounds CPU/time and V8 memory; no code/formula/macro evaluator exists. */
export const parseCustomerImportWorkbook = async (bytes: Buffer, filename: string,
  exactXlsxValues = false): Promise<CustomerImportWorkbook> => {
  const extension = extname(filename).slice(1).toLowerCase()
  if (!extensions.has(extension)) throw new CustomerImportError(400, 'UNSUPPORTED_FORMAT', 'Choose a supported spreadsheet file.')
  if (!bytes.length || bytes.length > COMMS_CUSTOMER_IMPORT_LIMITS.bytes) {
    throw new CustomerImportError(400, 'INPUT_TOO_LARGE', 'Choose a nonempty spreadsheet no larger than 8 MiB.')
  }
  if (activeParsers >= 2) throw new CustomerImportError(429, 'PARSER_BUSY', 'Two spreadsheets are already being parsed. Try again shortly.')
  activeParsers++
  try { return await new Promise<CustomerImportWorkbook>((resolve, reject) => {
    const worker = new Worker(customerImportParserWorker, { eval: true,
      workerData: { bytes, extension, exactXlsxValues, limits: COMMS_CUSTOMER_IMPORT_LIMITS,
        modulePath: createRequire(import.meta.url).resolve('xlsx'),
        xmlModulePath: createRequire(import.meta.url).resolve('saxes') },
      resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
    })
    let stopping = false
    const finish = (settle: () => void): void => {
      if (stopping) return
      stopping = true; clearTimeout(timeout)
      // Hold the permit until the worker has actually stopped, including on timeout.
      void worker.terminate().then(settle, settle)
    }
    const timeout = setTimeout(() => {
      finish(() => reject(new CustomerImportError(400, 'PARSER_TIMEOUT', 'The spreadsheet exceeded the ten-second parsing limit.')))
    }, COMMS_CUSTOMER_IMPORT_LIMITS.parserTimeoutMs)
    worker.once('message', (message: { ok: boolean; sheets?: unknown; code?: string; message?: string }) => {
      finish(() => {
        if (!message.ok) {
          reject(new CustomerImportError(400, message.code ?? 'INVALID_SOURCE', message.message ?? 'The spreadsheet is invalid.'))
          return
        }
        const parsed = CustomerImportWorkbookSchema.safeParse(message.sheets)
        if (!parsed.success) reject(new CustomerImportError(400, 'INVALID_SOURCE', 'The spreadsheet table is unsupported.'))
        else resolve(parsed.data)
      })
    })
    worker.once('error', () => {
      finish(() => reject(new CustomerImportError(400, 'PARSER_LIMIT', 'The spreadsheet exceeded the parser resource limits.')))
    })
    worker.once('exit', () => {
      if (stopping) return
      stopping = true; clearTimeout(timeout)
      reject(new CustomerImportError(400, 'PARSER_LIMIT', 'The spreadsheet parser could not complete.'))
    })
  }) } finally { activeParsers-- }
}
