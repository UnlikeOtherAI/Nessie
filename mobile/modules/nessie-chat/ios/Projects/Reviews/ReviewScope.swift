import Foundation

/// What a review to be started reads and which tracks run, as the web's `TrackPicker` sends it.
struct ReviewScope: Equatable {
  var tracks: Set<String>
  /// Only what changed since `changedSince` is read.
  var partial = false
  var changedSince = "main"
  var target = ""
  var workspace = ""
  var instruction = ""
  var approvedRules = ""

  init(project: ChatValue) {
    let chosen = project["defaultTracks"].items.map(\.text)
    tracks = Set(chosen.isEmpty ? ["security"] : chosen)
    target = project["decepticonTarget"].text
  }

  private static func trimmed(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  var ready: Bool {
    !tracks.isEmpty && (!partial || !Self.trimmed(changedSince).isEmpty)
  }

  /// The request's part of it; only a security project names its tracks.
  func request(security: Bool) -> [String: Any] {
    var body: [String: Any] = [:]
    if partial { body["scope"] = ["changedSince": Self.trimmed(changedSince)] }
    guard security else { return body }
    body["tracks"] = reviewTrackKinds.filter { tracks.contains($0) }
    guard tracks.contains("decepticon") else { return body }
    let engagement = [
      "target": target, "workspace": workspace, "instruction": instruction, "approveRoe": approvedRules
    ].mapValues(Self.trimmed).filter { !$0.value.isEmpty }
    if !engagement.isEmpty { body["decepticon"] = engagement }
    return body
  }
}
