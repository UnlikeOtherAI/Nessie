import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const test = join(root, 'mobile/test/finance-native')
const ios = join(root, 'mobile/modules/nessie-chat/ios')
const source = name => join(ios, name + '.swift')
const sources = dir => readdirSync(dir, { recursive: true }).filter(f => f.endsWith('.swift')).map(f => join(dir, f))
const work = mkdtempSync(join(tmpdir(), 'finance-native-'))
const run = (tool, args) => execFileSync(tool, args, { stdio: 'inherit' })
try {
  const executable = join(work, 'finance')
  run('swiftc', ['-swift-version', '5', source('ChatPath'), source('Finance/FinanceRoute'),
    source('Finance/FinanceGuideIndex'), source('Finance/FinanceGuideRoutes'),
    source('Finance/FinanceGuideGroups'), source('Finance/FinanceGuideTopics'),
    source('Finance/IssuerForm'), source('Finance/IssuerDefaults'), source('Finance/IssuerCatalogue'),
    source('Finance/CommercialFacts'), source('Finance/InvoiceCatalogue'), source('Finance/FinanceCommitment'),
    source('Finance/DraftContent'), source('Finance/DocumentFields'), source('Finance/SettlementAddress'), source('Finance/IssuedAddress'), source('Finance/PreparationAddress'), source('Finance/DraftAddress'), source('Finance/CustomerAddress'), source('Finance/BankConsent'), source('Finance/BankAddress'), source('Finance/PayableDraft'), source('Finance/CashPlanAddress'), source('Finance/RateSelection'), source('Finance/ReportAddress'), source('Finance/FinanceMonth'), source('Finance/LedgerAddress'), source('Finance/LedgerPosting'),
    source('Finance/PayrollAmounts'), source('Finance/ComplianceCalendar'), source('Finance/FinanceDecimal'), source('ChatWire'), source('Finance/CashEntry'), source('Finance/CashAllocation'),
    join(test, 'main.swift'), '-o', executable])
  run(executable, [])
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const flags = ['swiftc', '-swift-version', '5', '-sdk', sdk, '-target', 'arm64-apple-ios17.0-simulator']
  run('xcrun', [...flags, '-emit-module', '-module-name', 'NessieUI', '-emit-module-path', join(work, 'NessieUI.swiftmodule'),
    ...sources(join(root, 'packages/mobile-ui/ios/Sources/NessieUI'))])
  run('xcrun', [...flags, '-typecheck', '-I', work, ...sources(join(ios, 'Finance')),
    ...['ChatAPI', 'ChatWire', 'ChatAvatarImages', 'Catalogue.generated', 'ChatDrafts', 'ChatDraftStore', 'ChatSecretScan', 'ChatPath',
      'NativeCompanionSupport', 'ClientsRecordFinanceAccess', 'ClientsRecordFinanceSummary',
      'ClientsRecordFinanceSchedule'].map(source), join(test, '../chat-api-renewal/PresentationStubs.swift'),
    join(test, 'TypecheckStubs.swift')])
} finally {
  rmSync(work, { recursive: true, force: true })
}
