import NessieUI
import SwiftUI

/// The rule a supervised member's conversation carries, shown to everyone in it, as the web's
/// `SupervisionNotice`. It is read from the server each time the conversation opens and never kept.
/// A family names its parents; every other team says that its admins can read.
struct ChatSupervisionNotice: View {
  let api: ChatAPI
  let channelID: String
  let family: Bool
  /// Whether the signed-in person is a supervised member of a family, for a read that fails.
  var supervised = false

  @State private var lines: [String] = []

  var body: some View {
    VStack(spacing: NessieSpace.s4) {
      ForEach(lines, id: \.self) { NessieNotice($0, tone: .info) }
    }
    .padding(.horizontal, lines.isEmpty ? 0 : NessieSpace.s12)
    .task(id: [api.owner, channelID]) { await load() }
  }

  @MainActor private func load() async {
    do {
      let rule = try await api.get(
        "/api/v1/identity/channels/" + channelID + "/supervision", forceNetwork: true)
      var found: [String] = []
      if rule["readableBySupervisors"].yes {
        found.append(family ? await parentsLine() : L("Admins of this team can read this conversation."))
      }
      if rule["guidanceForYou"].yes {
        found.append(family
          ? familyHomeText("shell.memberRules.notice")
          : L("This team’s admins wrote guidance that agents here follow when they work for you."))
      }
      guard !Task.isCancelled, api.isActive else { return }
      lines = found
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      // A supervised person is still told, when the rule itself could not be read.
      lines = supervised ? [familyHomeText("shell.supervision.noticeFallback")] : []
    }
  }

  /// Names the parents, or says "your parents" when they cannot be read.
  private func parentsLine() async -> String {
    let fallback = familyHomeText("shell.supervision.noticeFallback")
    do {
      let users = try await api.get("/api/v1/identity/users").items
      let parents = users.filter {
        $0.id != api.userID && $0["deactivatedAt"].text.isEmpty
          && ["owner", "admin"].contains($0["role"].text)
      }
      let names = parents.map { $0["displayName"].text.isEmpty ? $0["email"].text : $0["displayName"].text }
        .filter { !$0.isEmpty }.prefix(3)
      return names.isEmpty
        ? fallback
        : familyHomeCount("shell.supervision.notice", names.count, ["names": familyList(Array(names))])
    } catch {
      return fallback
    }
  }
}
