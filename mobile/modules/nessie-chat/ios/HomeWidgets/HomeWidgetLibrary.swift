import Combine
import UIKit
import WidgetKit

/// A person's widgets on this device. It keeps them the same as in their iCloud, and gives the Home Screen the key it
/// reads their values with.
@MainActor final class HomeWidgetLibrary: ObservableObject {
  static let shared = HomeWidgetLibrary()
  /// Nessie Family has no widgets of its own.
  static let isOffered = Bundle.main.bundleIdentifier != "works.nessie.family"
  /// The kind of `HomeWidget` in the widget extension.
  private nonisolated static let kind = "works.nessie.home-widget"
  /// A key lasts as long as the sign-in it was made with. Opening the app renews it, at most this often.
  private static let renewal: TimeInterval = 6 * 60 * 60

  @Published private(set) var records: [HomeWidgetRecord] = []
  /// Nil until iCloud has answered.
  @Published private(set) var isInCloud: Bool?
  /// Why the widgets of the open team cannot read new values on this device.
  @Published private(set) var problem: String?

  private let store = HomeWidgetStore.shared
  private let cloud = HomeWidgetCloud()
  private weak var api: ChatAPI?
  private var user = ""
  private var query: NSMetadataQuery?
  private var observers: [NSObjectProtocol] = []
  private var exchanging = false
  private var again = false
  private var connected: [String: (what: Int, at: Date)] = [:]
  private var connecting: Task<Void, Never>?

  func widgets(of api: ChatAPI) -> [HomeWidgetRecord] {
    records.filter { $0.userID == api.userID && $0.teamID == api.teamID && $0.design != nil }
  }

  func picture(of record: HomeWidgetRecord) -> URL? { store?.picture(of: record) }
  func content(of record: HomeWidgetRecord) -> HomeWidgetContent? { store?.readContent(record.id) }

  /// A screen of a signed-in person opened.
  func admit(_ api: ChatAPI) {
    guard Self.isOffered, store != nil else { return }
    self.api = api
    if user != api.userID {
      user = api.userID
      reload()
      watch()
      exchange()
    }
    connect()
  }

  func save(_ design: HomeWidgetDesign, as earlier: HomeWidgetRecord, picture: (name: String, data: Data)?,
            keepsPicture: Bool) throws -> HomeWidgetRecord {
    guard let store else { throw CocoaError(.fileNoSuchFile) }
    var record = earlier
    record.design = design
    record.updatedAt = .now
    if let picture {
      try store.savePicture(picture.data, name: picture.name)
      record.picture = picture.name
    } else if !keepsPicture {
      record.picture = nil
    }
    try store.save(record)
    changed()
    return record
  }

  func remove(_ record: HomeWidgetRecord) throws {
    var gone = record
    (gone.design, gone.picture, gone.updatedAt) = (nil, nil, .now)
    try store?.save(gone)
    changed()
  }

  /// The person left this device. Their designs stay in their iCloud.
  func forget(_ person: String) {
    store?.forget(user: person)
    if user == person {
      user = ""
      api = nil
      query?.stop()
      query = nil
    }
    connected = connected.filter { !$0.key.hasPrefix(person) }
    reload()
    WidgetCenter.shared.reloadTimelines(ofKind: Self.kind)
  }

  private func changed() {
    reload()
    releaseStandIn()
    WidgetCenter.shared.reloadTimelines(ofKind: Self.kind)
    exchange()
    connect()
  }

  /// Without a widget on the Home Screen, the next one added shows the newest design again.
  private func releaseStandIn() {
    let store = store
    WidgetCenter.shared.getCurrentConfigurations { found in
      if let placed = try? found.get(), !placed.contains(where: { $0.kind == Self.kind }) { store?.forgetStandIn() }
    }
  }

  private func reload() { records = store?.all() ?? [] }

  // MARK: iCloud

  private func watch() {
    if observers.isEmpty {
      let center = NotificationCenter.default
      for name in [UIApplication.didBecomeActiveNotification, .NSUbiquityIdentityDidChange] {
        observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
          MainActor.assumeIsolated {
            self?.releaseStandIn()
            self?.exchange()
            self?.connect()
          }
        })
      }
      for name in [Notification.Name.NSMetadataQueryDidFinishGathering, .NSMetadataQueryDidUpdate] {
        observers.append(center.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
          MainActor.assumeIsolated {
            guard let self, let query = self.query, note.object as? NSMetadataQuery === query else { return }
            self.exchange()
          }
        })
      }
    }
    Task { @MainActor in
      guard query == nil, let folder = await cloud.folder(), query == nil else { return }
      let query = NSMetadataQuery()
      query.searchScopes = [NSMetadataQueryUbiquitousDataScope]
      query.predicate = NSPredicate(format: "%K BEGINSWITH %@", NSMetadataItemPathKey, folder.path + "/")
      query.start()
      self.query = query
    }
  }

  private func exchange() {
    guard let store, !user.isEmpty else { return }
    if exchanging { again = true; return }
    exchanging = true
    Task { @MainActor in
      let person = user
      let result = await cloud.exchange(store, user: person)
      exchanging = false
      isInCloud = result.isAvailable
      if person != user {
        // They left while iCloud was read. What came for them goes as well.
        if user.isEmpty { store.forget(user: person) }
        reload()
        return exchange()
      }
      if result.changed {
        reload()
        WidgetCenter.shared.reloadTimelines(ofKind: Self.kind)
        connect()
      }
      if again {
        again = false
        exchange()
      }
    }
  }

  // MARK: The key

  /// Tells the server what this device's widgets of the open team read, and keeps the key it answers with.
  func connect() {
    guard let store, let api, api.isActive, connecting == nil,
      let installation = UIDevice.current.identifierForVendor?.uuidString.lowercased() else { return }
    let reading = widgets(of: api).filter { $0.design?.readsData == true }
    let place = api.userID + "." + api.teamID
    var hasher = Hasher()
    for record in reading { hasher.combine(record.id); hasher.combine(record.updatedAt) }
    let what = hasher.finalize()
    if let last = connected[place], last.what == what, -last.at.timeIntervalSinceNow < Self.renewal { return }
    let hadFeed = store.feed(user: api.userID, team: api.teamID) != nil
    guard !reading.isEmpty || hadFeed else { return }
    connecting = Task { @MainActor in
      var moved = false
      do {
        if reading.isEmpty {
          try await api.get("/api/v1/integrations/home-widgets/feed/" + installation, "DELETE", nil, forceNetwork: true)
          store.forgetFeed(user: api.userID, team: api.teamID)
        } else {
          let widgets = reading.compactMap { record in
            record.design.map { ["id": record.id, "data": $0.sources] as [String: Any] }
          }
          let answer = try await api.get(
            "/api/v1/integrations/home-widgets/feed", "PUT",
            ["installationId": installation, "widgets": widgets], forceNetwork: true)
          let feed = HomeWidgetStore.Feed(key: answer["key"].text, endpoint: api.endpoint)
          guard api.isActive, api.userID == user, !feed.key.isEmpty else { throw CancellationError() }
          let isKept = store.saveFeed(feed, user: api.userID, team: api.teamID)
          guard isKept else { throw CocoaError(.fileWriteNoPermission) }
        }
        connected[place] = (what, .now)
        problem = nil
        WidgetCenter.shared.reloadTimelines(ofKind: Self.kind)
        // Something may have changed while the server answered.
        moved = true
      } catch is CancellationError {
        // The page closed. The next one that opens connects.
      } catch {
        problem = (error as? ChatFailure)?.message ?? error.localizedDescription
      }
      connecting = nil
      if moved { connect() }
    }
  }
}
