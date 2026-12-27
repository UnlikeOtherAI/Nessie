import Foundation

/// Central on-device storage for the pure-native iOS shell. Every item belongs to one of four
/// documented cleanup classes (`person`, `session`, `phone`, `device`) tracked in
/// `scripts/lint-person-stores.mjs`. Migrates legacy React Native `RCTAsyncLocalStorage_V1` values
/// once on upgrade so installed users keep their preferences and history cleanly.
@MainActor
public final class AppPersistence {
  public static let shared = AppPersistence()

  private let defaults = UserDefaults.standard
  private var navSaveWorkItem: DispatchWorkItem?
  private var pendingNav: Data?
  private var foldsCache: [String: Bool] = [:]
  private var foldsLoaded = false

  private enum Keys {
    static let navigation = "nessie.native.navigation.v1"
    static let folds = "nessie.native.folds.v1"
    static let language = "nessie.locale.v1"
    static let announcementDismissed = "nessie.announcement.dismissedRevision"
    static let peopleHere = "nessie.people.here.v1"
    static let legacyMigrated = "nessie.native.asyncStorageMigrated.v1"
    static func billingDismissed(_ userID: String) -> String { "nessie.billing.access.dismissed.\(userID)" }
    static func productCounts(_ endpoint: String) -> String {
      endpoint.contains("qa") ? "nessie.product-counts.qa.v1" : "nessie.product-counts.v1"
    }
  }

  private init() {
    migrateLegacyAsyncStorageIfNeeded()
  }

  // MARK: - Navigation Snapshot (session)

  public func loadNavigation() -> SavedNavigation? {
    guard let data = defaults.data(forKey: Keys.navigation) else { return nil }
    return try? JSONDecoder().decode(SavedNavigation.self, from: data)
  }

  public func saveNavigation(_ saved: SavedNavigation) {
    guard let data = try? JSONEncoder().encode(saved) else { return }
    pendingNav = data
    navSaveWorkItem?.cancel()
    let item = DispatchWorkItem { [weak self] in
      Task { @MainActor in self?.flushNavigation() }
    }
    navSaveWorkItem = item
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4, execute: item)
  }

  public func flushNavigation() {
    navSaveWorkItem?.cancel()
    navSaveWorkItem = nil
    guard let data = pendingNav else { return }
    pendingNav = nil
    defaults.set(data, forKey: Keys.navigation)
  }

  public func clearNavigation() {
    navSaveWorkItem?.cancel()
    navSaveWorkItem = nil
    pendingNav = nil
    defaults.removeObject(forKey: Keys.navigation)
  }

  // MARK: - Menu Folds (device)

  public func loadFolds() {
    guard !foldsLoaded else { return }
    foldsLoaded = true
    foldsCache = defaults.dictionary(forKey: Keys.folds) as? [String: Bool] ?? [:]
  }

  public func isFoldExpanded(menu: String, group: String, startsOpen: Bool) -> Bool {
    loadFolds()
    return foldsCache["\(menu):\(group)"] ?? startsOpen
  }

  public func setFoldExpanded(menu: String, group: String, expanded: Bool) {
    loadFolds()
    foldsCache["\(menu):\(group)"] = expanded
    defaults.set(foldsCache, forKey: Keys.folds)
  }

  // MARK: - Language & Device Preferences (device)

  public var savedLanguage: String? {
    get { defaults.string(forKey: Keys.language) }
    set {
      if let newValue { defaults.set(newValue, forKey: Keys.language) }
      else { defaults.removeObject(forKey: Keys.language) }
    }
  }

  public var dismissedAnnouncementRevision: String? {
    get { defaults.string(forKey: Keys.announcementDismissed) }
    set { defaults.set(newValue, forKey: Keys.announcementDismissed) }
  }

  public func productCounts(endpoint: String) -> String? {
    defaults.string(forKey: Keys.productCounts(endpoint))
  }

  public func setProductCounts(_ value: String, endpoint: String) {
    defaults.set(value, forKey: Keys.productCounts(endpoint))
  }

  // MARK: - Person-scoped Preferences (person)

  public func billingDismissedKey(userID: String) -> String? {
    defaults.string(forKey: Keys.billingDismissed(userID))
  }

  public func setBillingDismissedKey(_ value: String?, userID: String) {
    let key = Keys.billingDismissed(userID)
    if let value { defaults.set(value, forKey: key) } else { defaults.removeObject(forKey: key) }
  }

  public func forgetBillingDismissed(userID: String) {
    defaults.removeObject(forKey: Keys.billingDismissed(userID))
  }

  public var peopleHere: [String] {
    get { defaults.stringArray(forKey: Keys.peopleHere) ?? [] }
    set { defaults.set(newValue, forKey: Keys.peopleHere) }
  }

  // MARK: - Legacy React Native AsyncStorage One-Time Migration

  private func migrateLegacyAsyncStorageIfNeeded() {
    guard !defaults.bool(forKey: Keys.legacyMigrated) else { return }
    defaults.set(true, forKey: Keys.legacyMigrated)
    guard let appSupport = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
    else { return }
    let bundleID = Bundle.main.bundleIdentifier ?? ""
    let candidates = [
      appSupport.appendingPathComponent("\(bundleID)/RCTAsyncLocalStorage_V1/manifest.json"),
      appSupport.appendingPathComponent("RCTAsyncLocalStorage_V1/manifest.json"),
    ]
    for file in candidates {
      guard let data = try? Data(contentsOf: file),
            let manifest = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
      else { continue }
      importLegacyManifest(manifest)
      try? FileManager.default.removeItem(at: file.deletingLastPathComponent())
    }
  }

  private func importLegacyManifest(_ manifest: [String: Any]) {
    if defaults.string(forKey: Keys.language) == nil, let lang = manifest["nessie:locale"] as? String {
      defaults.set(CopyStore.normalizeLocale(lang), forKey: Keys.language)
    }
    if defaults.string(forKey: Keys.announcementDismissed) == nil,
       let rev = manifest[Keys.announcementDismissed] as? String {
      defaults.set(rev, forKey: Keys.announcementDismissed)
    }
    for (key, value) in manifest where key.hasPrefix("nessie.billing.access.dismissed.") {
      if let text = value as? String { defaults.set(text, forKey: key) }
    }
    for (key, value) in manifest where key.hasPrefix("nessie.product-counts.") {
      if let text = value as? String { defaults.set(text, forKey: key) }
    }
  }
}
