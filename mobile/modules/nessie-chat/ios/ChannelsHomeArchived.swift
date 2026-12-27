import Foundation

/// The Archived channels section: the way back to an archived room. It starts folded, the room
/// list is read only while it is open, and a room's info offers Unarchive once it is opened.
extension ChannelsHomeData {
  static let archivedSectionID = "archived"

  static func readArchivedChannels(_ api: ChatAPI) async -> [ChatValue]? {
    try? await api.get("/api/v1/messaging/channels?includeArchived=true").items
  }

  /// The archived rooms of what was read, by name.
  var archivedRooms: [ChatValue] {
    (archivedChannels ?? []).filter {
      !$0["archivedAt"].text.isEmpty && $0["type"].text != "dm" && $0["dashboardId"].text.isEmpty
        && isProjectOwned($0)
    }.sorted { $0["label"].text.localizedCaseInsensitiveCompare($1["label"].text) == .orderedAscending }
  }

  /// What the open section says while it has no room to list.
  var archivedNote: String {
    if archivedChannelsFailed { return L("Archived channels could not be loaded.") }
    return L(archivedChannels == nil ? "Loading…" : "There are no archived channels.")
  }
}
