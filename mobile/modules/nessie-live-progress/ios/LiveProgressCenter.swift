import ActivityKit
import Foundation

/// Watches the Live Activities the server starts on this phone (docs/standards/live-progress.md). It runs from the
/// moment the app is launched, also when iOS launches it behind the others for a new activity, where no JavaScript
/// can be counted on.
@available(iOS 17.2, *)
@MainActor
final class LiveProgressCenter {
  private typealias Shown = Activity<NessieLiveProgressAttributes>

  static let shared = LiveProgressCenter()

  /// What this phone is registered with is another now.
  var changed: (() -> Void)?

  private let permission = ActivityAuthorizationInfo()
  private let reports = LiveProgressReports()
  private var token: String?
  private var watched: Set<String> = []

  /// The token the server starts an activity through. Nil while the person has Live Activities switched off.
  var startToken: String? { permission.areActivitiesEnabled ? token : nil }

  func configure(apiOrigin: String) { reports.apiOrigin = apiOrigin }

  func start() {
    token = Shown.pushToStartToken.map(Self.hex)
    let onScreen = Shown.activities
    for activity in onScreen { watch(activity) }
    Task { await reports.sendDismissals(onScreen: Set(onScreen.map(\.id))) }
    Task {
      for await data in Shown.pushToStartTokenUpdates {
        token = Self.hex(data)
        changed?()
      }
    }
    Task { for await activity in Shown.activityUpdates { watch(activity) } }
    Task { for await _ in permission.activityEnablementUpdates { changed?() } }
  }

  /// Takes everything off the screen, for a person who signs out.
  func clear() async {
    for activity in Shown.activities {
      reports.dismissed(activity.id)
      await activity.end(nil, dismissalPolicy: .immediate)
    }
    Task { await reports.sendDismissals(onScreen: Set(Shown.activities.map(\.id))) }
  }

  private func watch(_ activity: Shown) {
    guard activity.activityState != .ended, activity.activityState != .dismissed,
      watched.insert(activity.id).inserted else { return }
    let id = activity.id
    reports.shown(id, key: activity.attributes.key)
    // iOS ends an activity after eight hours and the server starts the next: the old one leaves the screen.
    for earlier in Shown.activities
    where earlier.id != id && earlier.attributes.progressId == activity.attributes.progressId
      && earlier.activityState == .ended {
      Task { await earlier.end(nil, dismissalPolicy: .immediate) }
    }
    Task {
      if let data = activity.pushToken { await reports.token(Self.hex(data), of: id) }
      for await data in activity.pushTokenUpdates { await reports.token(Self.hex(data), of: id) }
    }
    Task {
      for await state in activity.activityStateUpdates {
        if state == .ended { return reports.ended(id) }
        guard state == .dismissed else { continue }
        reports.dismissed(id)
        return await reports.sendDismissals(onScreen: Set(Shown.activities.map(\.id)))
      }
    }
  }

  private static func hex(_ data: Data) -> String { data.map { String(format: "%02x", $0) }.joined() }
}
