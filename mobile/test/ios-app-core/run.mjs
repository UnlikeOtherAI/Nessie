// Compiles the pure-native Swift iOS app shell (`mobile/ios-app/Sources`) against the real
// NessieUI, NessieFamilyUI, NessieSession, NessieVoiceCall, NessieChat, NessieImmersive,
// NessieAppIcon, and NessieComputerLink Swift modules (WITHOUT ExpoModulesCore), and runs
// strict SwiftLint across `mobile/ios-app/Sources` and `mobile/ios-app/Tests`.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = name => fileURLToPath(new URL(name, import.meta.url))
const repoRoot = here('../../../')
const modules = here('../../modules/')
const iosApp = here('../../ios-app/')
const swiftIn = dir => readdirSync(dir, { recursive: true })
  .filter(name => name.endsWith('.swift'))
  .map(name => join(dir, name))

const dir = mkdtempSync(join(tmpdir(), 'ios-app-core-'))
try {
  const sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim()
  const swiftc = args => execFileSync('xcrun', [
    'swiftc', '-swift-version', '5', '-c', '-Onone', '-j2',
    '-sdk', sdk, '-target', 'arm64-apple-ios17.0-simulator', '-I', dir, ...args,
  ], { stdio: 'inherit', cwd: dir })
  const emit = (name, files) => swiftc([
    '-emit-module', '-parse-as-library', '-module-name', name,
    '-emit-module-path', join(dir, `${name}.swiftmodule`), ...files,
  ])

  const standIn = (name, body) => {
    const file = join(dir, `${name}StandIn.swift`)
    writeFileSync(file, body)
    emit(name, [file])
  }

  emit('NessieUI', swiftIn(here('../../../packages/mobile-ui/ios/Sources/NessieUI/')))
  emit('NessieFamilyUI', swiftIn(here('../../../packages/family-ui/ios/Sources/NessieFamilyUI/')))
  emit('WebRTC', [here('../ios-module/WebRtcStandIn.swift')])
  emit('NessieVoiceCall', swiftIn(join(modules, 'nessie-voice-call/ios/')))
  emit('NessieSession', swiftIn(join(modules, 'nessie-session/ios/')))
  emit('NessieImmersive', swiftIn(join(modules, 'nessie-immersive/ios/')))
  emit('NessieAppIcon', swiftIn(join(modules, 'nessie-app-icon/ios/')))
  emit('NessieComputerLink', swiftIn(join(modules, 'nessie-phone-keyboard/ios/')))

  const chat = swiftIn(join(modules, 'nessie-chat/ios/')).filter(file => !file.endsWith('/BasicChatSurface.swift'))
  swiftc([
    '-emit-module', '-parse-as-library', '-module-name', 'NessieChat',
    '-emit-module-path', join(dir, 'NessieChat.swiftmodule'),
    '-enable-batch-mode', '-driver-batch-size-limit', '40', '-continue-building-after-errors',
    ...chat, here('../ios-module/AgentSurfaceStandIn.swift'),
  ])

  standIn('FirebaseCore', `
import Foundation
public final class FirebaseApp {
  public static func app() -> FirebaseApp? { nil }
  public static func configure() {}
}
`)

  standIn('NessieDictationCore', `
import Foundation
public final class DictationNativeController {
  public var onEvent: ((String, [String: Any]) -> Void)?
  public init() {}
  public func startObserving() {}
  public func onAppEntersForeground() {}
  public func onAppEntersBackground() {}
  public func destroy() {}
  public func request(_ action: String, value: String = "", session: String = "") throws -> String { "{}" }
  public func copy(_ text: String) {}
  public func keyboardSessionStart(completion: @escaping (Result<Void, NSError>) -> Void) {}
  public func keyboardSessionStop() {}
  public func keyboardSessionStatus() throws -> String { "null" }
  public func keyboardTranscribed(_ id: String, text: String, failed: Bool) throws {}
  public func keyboardPending() throws -> String? { nil }
  public func keyboardClaim(_ id: String) throws -> Bool { false }
  public func keyboardFinish(_ id: String, text: String) throws -> Bool { false }
  public func keyboardRetry(_ id: String) throws {}
  public func keyboardCancel(_ id: String) throws {}
  public func startRecording(completion: @escaping (Result<Void, NSError>) -> Void) {}
  public func stopRecording() throws -> (tail: Data, segments: Int) { (Data(), 0) }
  public func cancelRecording() {}
}
public final class NDSherpaEngine: NSObject {
  public class var isCompiledIn: Bool { false }
  public var isLoaded: Bool { false }
  public func loadModel(atDirectory directory: String) throws {}
  public func transcribePCM16(_ pcm16Data: Data, sampleRate: Int) throws -> String { "" }
  public func releaseEngine() {}
}
`)

  standIn('NessieKelpieHost', `
import Foundation
import UIKit
@MainActor
public final class NessieKelpieIOSHost {
  public static let shared = NessieKelpieIOSHost()
  public func connectMain(_ window: UIWindow) {}
  public func disconnectMain(_ window: UIWindow) {}
  public func prepare(emit: @escaping (String) -> Void) -> String? { nil }
  public func receive(_ text: String) async throws {}
  public func retire(binding: String) {}
}
public enum EarlierPage {
  public static func sites() -> [String] { [] }
  public static func remove(_ sites: [String]) {}
  public static func removeFolders() throws {}
}
`)

  const generatedConfig = join(dir, 'NessieAppConfig.generated.swift')
  writeFileSync(generatedConfig, `
import Foundation
public enum NessieGeneratedConfig {
  public static let \`default\` = AppConfig(
    variant: .nessie, appName: "Nessie", bundleID: "com.unlikeotherai.nessie", scheme: "nessie",
    appGroup: "group.com.unlikeotherai.nessie.dictation", apiOrigin: "https://api.nessie.works",
    adminURL: "https://app.nessie.works", authCallbackURL: "nessie://auth/callback",
    consentCallbackURL: "nessie://connector/callback", usageEndpoint: "", guidesURL: "https://nessie.works/docs",
    version: "0.1.3", buildNumber: "27",
    chrome: AppConfig.VariantChrome(
      paper: "#07152C", ink: "#f2f4f8", muted: "#9aa4b2", accent: "#2f80ed", accentStrong: "#1c6dd0"
    )
  )
}
`)

  const appSources = swiftIn(join(iosApp, 'Sources'))
  swiftc([
    '-parse-as-library', '-module-name', 'Nessie',
    '-enable-batch-mode', '-driver-batch-size-limit', '40', '-continue-building-after-errors',
    ...appSources, generatedConfig,
  ])
  console.log(`iOS pure-native app core: ${appSources.length} Swift files compile cleanly without ExpoModulesCore`)

  const swiftlint = ['/Users/dictator/.homebrew/bin/swiftlint', '/opt/homebrew/bin/swiftlint', 'swiftlint']
    .find(bin => bin === 'swiftlint' || existsSync(bin))
  execFileSync(swiftlint, [
    'lint', '--strict', '--quiet', '--config', join(repoRoot, '.swiftlint.yml'),
    join(iosApp, 'Sources'), join(iosApp, 'Tests'),
  ], { stdio: 'inherit', cwd: repoRoot })
  console.log('iOS pure-native app core: SwiftLint --strict passed')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
