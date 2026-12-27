import Foundation
import UIKit

/// What this phone tells the server about the activities on it: the token each is updated through, and that the
/// person dismissed one. iOS starts and dismisses them while the app has no session at hand, so a report carries
/// only the key that came with the activity. What did not arrive is kept, and goes with the next start of the app.
@MainActor
final class LiveProgressReports {
  /// One activity, as far as the server was told about it.
  private struct Kept: Codable {
    var key: String
    var token: String?
    var dismissed = false
  }

  private static let originKey = "nessie.live-progress.api-origin"
  private static let keptKey = "nessie.live-progress.activities"
  private static let waits: [Duration] = [.zero, .seconds(2), .seconds(6)]

  private let storage = UserDefaults.standard

  var apiOrigin: String? {
    get { storage.string(forKey: Self.originKey) }
    set { storage.set(newValue, forKey: Self.originKey) }
  }

  private var kept: [String: Kept] {
    get {
      storage.data(forKey: Self.keptKey).flatMap { try? JSONDecoder().decode([String: Kept].self, from: $0) } ?? [:]
    }
    set { storage.set(try? JSONEncoder().encode(newValue), forKey: Self.keptKey) }
  }

  func shown(_ activity: String, key: String) {
    if kept[activity] == nil { kept[activity] = Kept(key: key) }
  }

  func token(_ token: String, of activity: String) async {
    guard let known = kept[activity], !known.dismissed, known.token != token else { return }
    if await send(["key": known.key, "activityToken": token]) { kept[activity]?.token = token }
  }

  func dismissed(_ activity: String) { kept[activity]?.dismissed = true }

  /// It ended by itself, or because the server said so: there is nothing left to tell.
  func ended(_ activity: String) {
    if kept[activity]?.dismissed == false { kept[activity] = nil }
  }

  /// Tells the server what is no longer on this phone. An activity can go away while the app is not running.
  func sendDismissals(onScreen: Set<String>) async {
    for (activity, known) in kept where known.dismissed || !onScreen.contains(activity) {
      dismissed(activity)
      if await send(["key": known.key, "dismissed": true]) { kept[activity] = nil }
    }
  }

  /// True once the server answered. A 404 settles a report as well: it no longer follows this one.
  private func send(_ report: [String: Any]) async -> Bool {
    guard let apiOrigin, let url = URL(string: apiOrigin + "/api/v1/messaging/live-progress/devices/report"),
      let body = try? JSONSerialization.data(withJSONObject: report) else { return false }
    let application = UIApplication.shared
    var work = UIBackgroundTaskIdentifier.invalid
    let finish = {
      if work != .invalid { application.endBackgroundTask(work) }
      work = .invalid
    }
    work = application.beginBackgroundTask(withName: Self.keptKey, expirationHandler: finish)
    defer { finish() }
    var request = URLRequest(url: url, timeoutInterval: 8)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = body
    for wait in Self.waits {
      try? await Task.sleep(for: wait)
      guard let (_, response) = try? await URLSession.shared.data(for: request) else { continue }
      let status = (response as? HTTPURLResponse)?.statusCode ?? 0
      if (200..<300).contains(status) || status == 404 { return true }
    }
    return false
  }
}
