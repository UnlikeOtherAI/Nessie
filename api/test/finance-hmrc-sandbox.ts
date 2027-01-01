import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { runVatSandbox, SandboxError, type SandboxOptions } from '../src/services/finance-hmrc-vat/sandbox.js'
import type { VatPeriod, VatFigures } from '../src/services/finance-hmrc-vat/vat-return.js'
import { demoOptions, exampleBoxes } from './fixtures/finance-hmrc-examples.js'
import { desktopHeaders } from './fixtures/finance-hmrc-desktop.js'
import { authorise } from './fixtures/finance-hmrc-callback.js'

type Ask = (prompt: string) => Promise<string>

async function hmrcOptions(ask: Ask): Promise<SandboxOptions> {
  const {
    HMRC_SANDBOX_CLIENT_ID: clientId, HMRC_SANDBOX_CLIENT_SECRET: clientSecret,
    HMRC_SANDBOX_VRN: testVrn, HMRC_SANDBOX_DEVICE: device,
  } = process.env
  if (!clientId || !clientSecret || !testVrn || !/^\d{9}$/.test(testVrn) || !device) {
    throw new SandboxError('Missing HMRC sandbox settings. See docs/testing/finance-hmrc-vat.md.')
  }
  if (!stdin.isTTY || !stdout.isTTY) throw new SandboxError('Use an interactive terminal for HMRC tests.')
  console.log('Use only an HMRC test organisation and its sandbox Government Gateway account.')
  console.log('HMRC receives device ID, OS user, system, network addresses, timezone and display details.')
  console.log('This developer tool has no MFA or licence key. Check missing headers with HMRC first.')
  if (await ask('Send device data to the HMRC sandbox? Type YES to continue. ') !== 'YES') {
    throw new SandboxError('Cancelled before connecting to HMRC.')
  }
  const { pinnedFetch } = await import('@nessie/runtime/url-safety')
  return {
    clientId, clientSecret, testVrn,
    transport: pinnedFetch,
    deviceHeaders: await desktopHeaders(device),
    authorise: login => authorise(login, link => console.log('Open this local sign-in link on this computer.\n' + link)),
  }
}

function label(period: VatPeriod) {
  return period.start + ' to ' + period.end + ' · due ' + period.due
}

function review(figures: VatFigures) {
  const rows = [
    ['VAT on sales', figures.vatDueSales],
    ['VAT on acquisitions', figures.vatDueAcquisitions],
    ['Total VAT due', figures.totalVatDue],
    ['VAT reclaimed', figures.vatReclaimedCurrPeriod],
    [figures.totalVatDue < figures.vatReclaimedCurrPeriod ? 'VAT to reclaim' : 'VAT to pay', figures.netVatDue],
    ['Sales excluding VAT', figures.totalValueSalesExVAT],
    ['Purchases excluding VAT', figures.totalValuePurchasesExVAT],
    ['Goods supplied from NI to the EU', figures.totalValueGoodsSuppliedExVAT],
    ['Goods acquired in NI from the EU', figures.totalAcquisitionsExVAT],
  ] as const
  rows.forEach(([title, value], i) => console.log((i + 1) + '  ' + title.padEnd(34) + ' GBP ' + value.toFixed(i < 5 ? 2 : 0)))
}

async function main() {
  const [mode, example = 'payment', ...rest] = process.argv.slice(2)
  if ((mode !== '--demo' && mode !== '--sandbox') || rest.length) {
    throw new SandboxError('Choose --demo or --sandbox and an optional example (payment, repayment, nil).')
  }
  const boxes = exampleBoxes(example)
  const demo = mode === '--demo'
  console.log(demo ? 'Offline simulation · No network calls' : 'HMRC sandbox · Test data only')
  const terminal = createInterface({ input: stdin, output: stdout })
  const lines = stdin.isTTY ? undefined : terminal[Symbol.asyncIterator]()
  const ask: Ask = async prompt => {
    if (!lines) return terminal.question(prompt)
    stdout.write(prompt)
    const line = await lines.next()
    if (line.done) throw new SandboxError('Input closed. No return was sent.')
    return line.value
  }
  try {
    const options = demo ? demoOptions() : await hmrcOptions(ask)
    const result = await runVatSandbox(options, boxes, {
      choose: async periods => {
        periods.forEach((period, i) => console.log((i + 1) + '. ' + label(period)))
        const choice = await ask('Choose a period by number or press Enter to cancel. ')
        if (!choice) return undefined
        if (!/^[1-9]\d*$/.test(choice)) throw new SandboxError('Invalid period number.')
        return Number(choice) - 1
      },
      confirm: async (period, figures) => {
        console.log('\nSynthetic ' + example + ' example · Test VRN ' + options.testVrn + ' · ' + label(period))
        review(figures)
        console.log('\nBusiness declaration (test only)')
        console.log('When you submit this VAT information you are making a legal declaration that the information is true and complete.')
        console.log('A false declaration can result in prosecution.')
        return await ask('Type SUBMIT TEST to confirm this example or press Enter to cancel. ') === 'SUBMIT TEST'
      },
    })
    if (result.status === 'no_periods') console.log('No open VAT periods have ended.')
    else if (result.status === 'cancelled') console.log('Cancelled. No return was sent.')
    else {
      console.log(demo ? 'Simulated receipt' : 'HMRC sandbox receipt')
      console.log(JSON.stringify(result, null, 2))
    }
  } finally {
    terminal.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof SandboxError ? error.message : 'VAT sandbox unavailable. Check the setup guide.')
  process.exitCode = 1
})
