import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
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
  run('swiftc', ['-swift-version', '5', source('ChatPath'), source('Finance/FinanceRoute'), source('Finance/FinanceBookPath'),
    source('Finance/IssuerForm'), source('Finance/IssuerDefaults'), source('Finance/IssuerCatalogue'),
    source('Finance/ReceiptScanFields'),
    source('Finance/CommercialFacts'), source('Finance/InvoiceCatalogue'), source('Finance/FinanceCommitment'),
    source('Finance/DraftContent'), source('Finance/DocumentFields'), source('Finance/SettlementAddress'), source('Finance/IssuedAddress'), source('Finance/PreparationAddress'), source('Finance/DraftAddress'), source('Finance/CustomerAddress'), source('Finance/BankConsent'), source('Finance/BankAddress'), source('Finance/PayableDraft'), source('Finance/CashPlanAddress'), source('Finance/RateSelection'), source('Finance/ReportAddress'), source('Finance/FinanceMonth'), source('Finance/LedgerAddress'), source('Finance/LedgerPosting'),
    source('Finance/PayrollAmounts'), source('Finance/ComplianceCalendar'), source('Finance/FinanceDecimal'), source('ChatWire'), source('Finance/CashEntry'), source('Finance/CashAllocation'),
    source('Admin/Apps/AppBooksChoice'), join(test, 'books.swift'), join(test, 'main.swift'), '-o', executable])
  run(executable, [])
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const flags = ['--sdk', 'iphonesimulator', 'swiftc', '-swift-version', '5', '-sdk', sdk, '-target', 'arm64-apple-ios17.0-simulator']
  const app = process.argv.includes('--simulator')
  const compile = app ? ['-whole-module-optimization', '-j', '3', '-parse-as-library'] : []
  const library = app ? [...compile, '-emit-library', '-static', '-o', join(work, 'libNessieUI.a')] : []
  run('xcrun', [...flags, ...library, '-emit-module', '-module-name', 'NessieUI', '-emit-module-path', join(work, 'NessieUI.swiftmodule'),
    ...sources(join(root, 'packages/mobile-ui/ios/Sources/NessieUI'))])
  const inputs = ['-I', work, ...sources(join(ios, 'Finance')),
    ...['ChatAPI', 'ChatAPI+ReadCache', 'ChatUploadProgress', 'AgentDisplayName', 'ChatReadCache', 'ChatReadCache+Disk', 'NativeDeltaCodec', 'ChatWire', 'ChatAvatarImages', 'AvatarVector', 'Catalogue.generated', 'ChatDrafts', 'ChatDraftStore', 'PersonStore', 'ChatSecretScan', 'SecretOnScreen', 'ChatPath',
      'NativeCompanionSupport', 'ClientsRecordFinanceAccess', 'ClientsRecordFinanceSummary',
      'ClientsRecordFinanceSchedule', 'Media/MediaKind'].map(source), join(test, '../chat-api-renewal/PresentationStubs.swift'),
    join(test, 'TypecheckStubs.swift')]
  if (app) {
    const bundle = join(work, 'FinancePreview.app')
    mkdirSync(bundle)
    run('xcrun', [...flags, ...compile, ...inputs, join(test, 'Simulator.swift'), '-L', work, '-lNessieUI',
      '-o', join(bundle, 'FinancePreview')])
    run('xcrun', ['xcstringstool', 'compile', '--output-directory', bundle, join(ios, 'Finance.xcstrings')])
    writeFileSync(join(bundle, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>works.nessie.financepreview</string>
<key>CFBundleName</key><string>Finance Preview</string>
<key>CFBundleExecutable</key><string>FinancePreview</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
<key>LSRequiresIPhoneOS</key><true/>
<key>MinimumOSVersion</key><string>17.0</string>
<key>UIDeviceFamily</key><array><integer>1</integer><integer>2</integer></array>
<key>UILaunchScreen</key><dict/>
</dict></plist>`)
    run('codesign', ['-s', '-', bundle])
    run('ditto', ['-c', '-k', '--keepParent', bundle, join(process.cwd(), 'FinancePreview.zip')])
  } else {
    run('xcrun', [...flags, '-typecheck', ...inputs])
  }
} finally {
  rmSync(work, { recursive: true, force: true })
}
