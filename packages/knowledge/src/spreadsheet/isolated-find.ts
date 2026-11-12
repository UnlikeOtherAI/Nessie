import { createRequire } from 'node:module'
import { Worker } from 'node:worker_threads'
import { SPREADSHEET_ERROR_CODES } from '@nessie/schemas'
import {
  findInWorkbook, replaceInWorkbook, SpreadsheetEngineError,
  type FindOptions, type FindResult, type ReplaceOptions, type ReplaceResult, type SpreadsheetEngineModel,
} from '@nessie/spreadsheet'

// Keep the documented JavaScript subset, including captures and Unicode.
// A syntax blacklist is validation, not an execution bound. Both matching and
// replacement run off the request thread, with a deadline for the whole scan.
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const library = await import(workerData.library);
    if (workerData.options.inFormulas) {
      const { initFormulaTokenizer } = await import(workerData.tokenizer);
      await initFormulaTokenizer();
    }
    const { UserModel } = require(workerData.engine);
    const model = library.wrapNodeModel(UserModel.fromBytes(workerData.bytes, 'en'));
    const result = workerData.replace
      ? library.replaceInWorkbook(model, workerData.options)
      : library.findInWorkbook(model, workerData.options);
    parentPort.postMessage({ result });
  } catch (error) {
    parentPort.postMessage({ error: { message: error.message, code: error.code } });
  }
})();
`

const isolate = async <T extends FindResult | ReplaceResult>(
  model: SpreadsheetEngineModel, options: FindOptions | ReplaceOptions, replace: boolean,
): Promise<T> => {
  const wireOptions = { ...options }
  delete wireOptions.getTokens
  const worker = new Worker(WORKER_SOURCE, {
    eval: true, execArgv: [],
    workerData: { bytes: model.toBytes(), options: wireOptions, replace,
      library: import.meta.resolve('@nessie/spreadsheet'),
      tokenizer: import.meta.resolve('@nessie/spreadsheet/node'),
      engine: createRequire(import.meta.url).resolve('@ironcalc/nodejs') },
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 16, stackSizeMb: 4 },
  })
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await new Promise<T>((resolve, reject) => {
      timer = setTimeout(() => reject(new SpreadsheetEngineError(
        SPREADSHEET_ERROR_CODES.batchRejected, 'The regular expression exceeded its execution limit',
      )), 2_000)
      worker.once('message', (message: { result?: T; error?: { message: string; code?: string } }) => {
        if (message.result) resolve(message.result)
        else reject(new SpreadsheetEngineError(message.error?.code ?? SPREADSHEET_ERROR_CODES.batchRejected,
          message.error?.message ?? 'Regular expression evaluation failed'))
      })
      worker.once('error', reject)
      worker.once('exit', () => reject(new SpreadsheetEngineError(
        SPREADSHEET_ERROR_CODES.batchRejected, 'Regular expression evaluation stopped',
      )))
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

export const findInWorkbookBounded = (model: SpreadsheetEngineModel, options: FindOptions): Promise<FindResult> =>
  options.regex ? isolate<FindResult>(model, options, false) : Promise.resolve(findInWorkbook(model, options))

export const replaceInWorkbookBounded = async (
  model: SpreadsheetEngineModel, options: ReplaceOptions,
): Promise<ReplaceResult> => {
  if (!options.regex) return replaceInWorkbook(model, options)
  // The isolated plan is applied only after it finished successfully. Timeout
  // cannot produce partial edits, and the caller still owns the page lock.
  const result = await isolate<ReplaceResult>(model, options, true)
  model.pauseEvaluation()
  try {
    for (const cell of result.replaced) model.setUserInput(cell.sheet, cell.row, cell.column, cell.after)
  } finally { model.resumeEvaluation() }
  model.evaluate()
  return result
}
