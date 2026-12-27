import Foundation
import NessieSession
import Security
import UIKit
import UserNotifications

/// Registers the device APNs token with `/api/v1/messaging/devices`, manages recovery/ownership
/// keys via `NessieSessionHost`, removes the token on sign-out, and reports the active push surface.
@MainActor
public final class PushService {
  private let config: AppConfig
  private let store: SessionStore
  private let nav: NavController
  private let defaultThreadProvider: (String) -> String?

  private var apnsToken: String?
  private var toldToken: String?
  private var refusedToken: String?
  private var registered = false
  private var active = false
  private var runID = 0

  private let clientID = UUID().uuidString.lowercased()
  private var surfaceSequence: Int64 = 0
  private var surfacePulse: ServicePulse?
  private var lastSurfaceJSON = ""

  public init(
    config: AppConfig,
    store: SessionStore,
    nav: NavController,
    defaultThreadProvider: @escaping (String) -> String?
  ) {
    self.config = config
    self.store = store
    self.nav = nav
    self.defaultThreadProvider = defaultThreadProvider
  }

  public func start(foreground: Bool) {
    stop()
    active = true
    runID += 1
    registered = false
    refusedToken = nil
    requestPermissionsAndRegister()
    if let token = apnsToken {
      Task { [weak self] in await self?.registerToken(token, run: self?.runID ?? 0) }
    }
    lastSurfaceJSON = currentSurfaceJSON()
    surfacePulse = ServicePulse(interval: 25, foreground: foreground, run: { [weak self] _ in
      await self?.sendCurrentSurface()
    }, onLeave: { [weak self] in
      await self?.sendSurface(nil)
    })
    surfacePulse?.start()
  }

  public func stop() {
    active = false
    runID += 1
    surfacePulse?.stop()
    surfacePulse = nil
  }

  public func setForeground(_ isFront: Bool) {
    surfacePulse?.setForeground(isFront)
    if isFront, active, !registered, refusedToken == nil {
      requestPermissionsAndRegister()
      if let token = apnsToken {
        let run = runID
        Task { [weak self] in await self?.registerToken(token, run: run) }
      }
    }
  }

  public func onNavigationOrFeedsChanged() {
    guard active else { return }
    let next = currentSurfaceJSON()
    if next != lastSurfaceJSON {
      surfacePulse?.triggerNow()
    }
  }

  public func didRegisterDeviceToken(_ deviceToken: Data) {
    let hex = deviceToken.map { String(format: "%02x", $0) }.joined()
    apnsToken = hex
    guard active else { return }
    let run = runID
    Task { [weak self] in await self?.registerToken(hex, run: run) }
  }

  public func removeBeforeSignOut() async {
    runID += 1
    guard let token = toldToken else { return }
    let encoded = token.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? token
    let removed = await withTaskGroup(of: Bool.self) { group in
      group.addTask { [store] in
        guard let (_, resp) = try? await store.http.send("/api/v1/messaging/devices/\(encoded)", method: "DELETE")
        else { return false }
        return (200...299).contains(resp.statusCode)
      }
      group.addTask {
        try? await Task.sleep(for: .seconds(3))
        return false
      }
      let first = await group.next() ?? false
      group.cancelAll()
      return first
    }
    toldToken = nil
    registered = false
    if !removed { giveUpToken() }
  }

  public func giveUpToken() {
    UIApplication.shared.unregisterForRemoteNotifications()
    apnsToken = nil
    toldToken = nil
    registered = false
  }

  public static func dismissDeliveredNotifications() {
    UNUserNotificationCenter.current().removeAllDeliveredNotifications()
  }

  public static func registerNotificationCategories() {
    let answer = UNNotificationAction(identifier: "answer", title: "Answer", options: [.foreground])
    let decline = UNNotificationAction(identifier: "decline", title: "Decline", options: [.destructive])
    let incomingCall = UNNotificationCategory(
      identifier: "incoming-calls", actions: [answer, decline], intentIdentifiers: [], options: []
    )
    UNUserNotificationCenter.current().setNotificationCategories([incomingCall])
  }

  private func requestPermissionsAndRegister() {
    #if targetEnvironment(simulator)
    return
    #else
    let center = UNUserNotificationCenter.current()
    center.getNotificationSettings { settings in
      switch settings.authorizationStatus {
      case .notDetermined:
        center.requestAuthorization(options: [.alert, .badge, .sound]) { granted, _ in
          if granted { DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() } }
        }
      case .authorized, .provisional, .ephemeral:
        DispatchQueue.main.async { UIApplication.shared.registerForRemoteNotifications() }
      default:
        break
      }
    }
    #endif
  }

  private func registerToken(_ token: String, run: Int) async {
    guard active, run == runID else { return }
    if token == (registered ? toldToken : refusedToken) { return }
    do {
      var recovery = try await NessieSessionHost.pushKey("push-recovery-key")
      if recovery == nil {
        recovery = randomHex(32)
        try await NessieSessionHost.keepPushKey("push-recovery-key", value: recovery ?? "")
      }
      let proof = try await NessieSessionHost.pushKey("push-ownership-proof")
      toldToken = token
      var body: [String: Any] = [
        "platform": "ios",
        "token": token,
        "appVersion": config.version,
        "apnsEnvironment": Self.apnsEnvironment(),
        "deviceRecoveryKey": recovery ?? "",
      ]
      if let proof { body["ownershipProof"] = proof }
      let data = try await store.http.readData("/api/v1/messaging/devices", method: "POST", body: body)
      guard run == runID else { return }
      let issued = data["ownershipProof"].text
      if !issued.isEmpty { try? await NessieSessionHost.keepPushKey("push-ownership-proof", value: issued) }
      registered = true
    } catch let failure as APIFailure where failure.code == "DEVICE_OWNERSHIP_PROOF_REQUIRED" {
      refusedToken = token
      toldToken = nil
      giveUpToken()
    } catch {
      // Retries next foreground
    }
  }

  private func randomHex(_ byteCount: Int) -> String {
    var bytes = [UInt8](repeating: 0, count: byteCount)
    _ = SecRandomCopyBytes(kSecRandomDefault, byteCount, &bytes)
    return bytes.map { String(format: "%02x", $0) }.joined()
  }

  private static func apnsEnvironment() -> String {
    guard let url = Bundle.main.url(forResource: "embedded", withExtension: "mobileprovision"),
          let data = try? Data(contentsOf: url),
          let text = String(data: data, encoding: .isoLatin1),
          text.contains("<key>aps-environment</key>") else {
      #if DEBUG
      return "sandbox"
      #else
      return "production"
      #endif
    }
    if let range = text.range(of: "<key>aps-environment</key>") {
      let tail = text[range.upperBound...].prefix(120)
      if tail.contains("<string>development</string>") { return "sandbox" }
    }
    return "production"
  }

  // MARK: - Push Surface Presence

  private func currentSurface() -> [String: Any]? {
    guard nav.state.sheet == nil, let top = nav.state.top else { return nil }
    return Self.surface(of: top.address, feedOf: defaultThreadProvider)
  }

  private func currentSurfaceJSON() -> String {
    guard let surface = currentSurface() else { return "null" }
    return JSONStringify.object(surface)
  }

  private func sendCurrentSurface() async {
    let surface = currentSurface()
    lastSurfaceJSON = surface.map(JSONStringify.object) ?? "null"
    await sendSurface(surface)
  }

  private func sendSurface(_ surface: [String: Any]?) async {
    let nowMicros = Int64(Date().timeIntervalSince1970 * 1_000_000)
    surfaceSequence = max(surfaceSequence + 1, nowMicros)
    let body: [String: Any] = [
      "clientId": clientID,
      "sequence": String(surfaceSequence),
      "surface": surface ?? NSNull(),
    ]
    _ = try? await store.http.readData("/api/v1/identity/push-surfaces/heartbeat", method: "POST", body: body)
  }

  public static func surface(of address: String, feedOf: (String) -> String?) -> [String: Any]? {
    let parts = ScreenBarRoutes.normalizePathname(address).split(separator: "/").map(String.init)
    guard parts.count >= 2 else { return nil }
    let section = parts[0], id = parts[1], rest = Array(parts.dropFirst(2))
    let tab = ScreenBarRoutes.queryItems(ScreenBarRoutes.queryOf(address)).first(where: { $0.name == "tab" })?.value
    if section == "channels", ScreenBarRoutes.isUUID(id) {
      guard tab == nil || tab == "messages" else { return nil }
      if rest.isEmpty {
        guard let feed = feedOf(id) else { return nil }
        return ["kind": "channel", "channelId": id, "threadId": feed, "rootMessageId": NSNull()]
      }
      if rest.count == 2, rest[0] == "threads", ScreenBarRoutes.isUUID(rest[1]) {
        return ["kind": "channel", "channelId": id, "threadId": rest[1], "rootMessageId": NSNull()]
      }
      if rest.count == 4, rest[0] == "threads", ScreenBarRoutes.isUUID(rest[1]),
         rest[2] == "replies", ScreenBarRoutes.isUUID(rest[3]) {
        return ["kind": "channel", "channelId": id, "threadId": rest[1], "rootMessageId": rest[3]]
      }
      return nil
    }
    if section == "projects", ScreenBarRoutes.isUUID(id), rest == ["board"] {
      return ["kind": "project_board", "projectId": id]
    }
    if section == "knowledge-base", id == "spaces", !rest.isEmpty, ScreenBarRoutes.isUUID(rest[0]),
       rest.count == 1 || (rest.count >= 2 && rest[1] == "items") {
      return ["kind": "knowledge_space", "spaceId": rest[0]]
    }
    if section == "admin", rest.isEmpty {
      if id == "automations", tab == nil || tab == "triggers" { return ["kind": "triggers"] }
      if id == "usage" { return ["kind": "ops_usage"] }
    }
    return nil
  }
}
