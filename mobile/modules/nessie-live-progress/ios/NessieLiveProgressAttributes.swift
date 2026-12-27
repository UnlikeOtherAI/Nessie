import ActivityKit

/// One live progress on this phone. The server starts and updates it by the name of this type, and the fields are the
/// ones of `packages/schemas/src/live-progress.ts` (docs/standards/live-progress.md). The app and its widget extension
/// both compile this file, and iOS matches the two by the type's name.
struct NessieLiveProgressAttributes: ActivityAttributes {
  /// What changes while the work moves. A newer server may send a state this app does not know, so it stays a word.
  struct ContentState: Codable, Hashable {
    var state: String
    /// What `done` and `total` count: `steps` or `tickets`.
    var parts: String
    var title: String?
    var detail: String?
    /// The built-in board column `detail` names, which the phone translates.
    var detailKey: String?
    var done: Int
    var total: Int
    var fraction: Double
    var stepDone: Int?
    var stepTotal: Int?
    var stepUnit: String?
    /// Seconds since 1970.
    var changedAt: Int
  }

  var progressId: String
  var agentName: String
  /// Where the work was asked for: what a tap opens.
  var path: String
  /// Speaks for this one progress on this one phone (`LiveProgressReports`).
  var key: String
}
