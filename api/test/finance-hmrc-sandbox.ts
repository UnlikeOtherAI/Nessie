import { createInterface } from 'node:readline/promises'
import { stdin, stdout } from 'node:process'
import { sandboxAttempts } from './fixtures/finance-hmrc-attempts.js'
import { checkVatSandbox, reconcileVatSandbox, runVatSandbox, SandboxError, type SandboxOptions } from '../src/services/finance-hmrc-vat/sandbox.js'
import type { VatPeriod, VatFigures } from '../src/services/finance-hmrc-vat/vat-return.js'
import { demoOptions, exampleBoxes } from './fixtures/finance-hmrc-examples.js'
import { confirmDeviceUse, desktopHeaders, runnerRevision } from './fixtures/finance-hmrc-desktop.js'
import { authorise } from './fixtures/finance-hmrc-callback.js'

type Ask = (prompt: string) => Promise<string>

async function hmrcOptions(ask: Ask, example: string): Promise<SandboxOptions> {
  const {
    HMRC_SANDBOX_CLIENT_ID: clientId, HMRC_SANDBOX_CLIENT_SECRET: clientSecret,
    HMRC_SANDBOX_VRN: testVrn, HMRC_SANDBOX_DEVICE: device,
  } = process.env
  if (!clientId || !clientSecret || !testVrn || !/^\d{9}$/.test(testVrn) || !device) {
    throw new SandboxError('Missing HMRC sandbox settings. See docs/testing/finance-hmrc-vat.md.')
  }
  if (!stdin.isTTY || !stdout.isTTY) throw new SandboxError('Use an interactive terminal for HMRC tests.')
  if (process.env.SSH_CONNECTION || process.env.SSH_TTY) throw new SandboxError('Run locally on the test desktop.')
  const scenario = process.env.HMRC_SANDBOX_SCENARIO
  if (scenario !== undefined && scenario !== 'NOT_FOUND' && scenario !== 'DUPLICATE_SUBMISSION'
    && scenario !== 'TAX_PERIOD_NOT_ENDED') throw new SandboxError('Unsupported test scenario.')
  console.log('Use a dedicated local workstation and an HMRC-created test organisation only.')
  console.log('HMRC fraud checks receive real local IPs, MAC addresses, OS login (including domain), system, timezone and displays.')
  console.log('A persistent UUID is stored in ~/.nessie/hmrc-sandbox/device-id and sent before sign-in.')
  console.log('Test figures and receipt IDs stay in ~/.nessie/hmrc-sandbox/attempts for reconciliation.')
  console.log('Review docs/testing/finance-hmrc-vat.md and your test privacy notice before proceeding.')
  console.log('Only continue if the test owner has documented the data use and discussed missing MFA and licence headers with HMRC.')
  await confirmDeviceUse(ask)
  const version = runnerRevision()
  const { pinnedFetch } = await import('@nessie/runtime/url-safety')
  return {
    clientId, clientSecret, testVrn,
    transport: pinnedFetch,
    deviceHeaders: await desktopHeaders(device, version), scenario,
    claim: sandboxAttempts(testVrn).claimFor(example, version, id => console.log('Local attempt ID ' + id)),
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
    [figures.netVatDue === 0 ? 'No VAT balance' : figures.totalVatDue < figures.vatReclaimedCurrPeriod ? 'VAT to reclaim' : 'VAT to pay', figures.netVatDue],
    ['Sales excluding VAT', figures.totalValueSalesExVAT],
    ['Purchases excluding VAT', figures.totalValuePurchasesExVAT],
    ['Goods supplied from NI to the EU', figures.totalValueGoodsSuppliedExVAT],
    ['Goods acquired in NI from the EU', figures.totalAcquisitionsExVAT],
  ] as const
  rows.forEach(([title, value], i) => console.log((i + 1) + '  ' + title.padEnd(34) + ' GBP ' + value.toFixed(i < 5 ? 2 : 0)))
}

async function main() {
  const [mode, arg, ...rest] = process.argv.slice(2)
  const demo = mode === '--demo'
  const submit = demo || mode === '--sandbox'
  const reconcile = mode === '--reconcile'
  if (rest.length || (!submit && !reconcile && (arg || (mode !== '--headers' && mode !== '--feedback')))
    || (reconcile && !arg)) {
    throw new SandboxError('Choose --demo or --sandbox [payment|repayment|nil], --headers, --feedback or --reconcile <id>.')
  }
  const example = submit ? arg ?? 'payment' : 'nil'
  const boxes = exampleBoxes(example)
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
    const options = demo ? demoOptions() : await hmrcOptions(ask, example)
    if (reconcile) {
      const record = await sandboxAttempts(options.testVrn).load(arg!)
      console.log(await reconcileVatSandbox(options, record.key, record.figures))
      return
    }
    if (!submit) {
      console.log(await checkVatSandbox(options, mode === '--feedback'))
      return
    }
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
        console.log('Example figures are for January–March 2026. HMRC may supply a different test period.')
        console.log('No money moves. The test does not settle VAT or change your Finance calendar.')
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
      console.log('Test only. No payment or refund was made.')
    }
  } finally {
    terminal.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof SandboxError ? error.message : 'VAT sandbox unavailable. Check the setup guide.')
  process.exitCode = 1
})
