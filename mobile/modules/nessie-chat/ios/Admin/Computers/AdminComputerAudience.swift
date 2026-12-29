import NessieUI
import SwiftUI

/// One computer in the list: its state, and who can use it with the two fast changes.
struct AdminComputerRow: View {
  let session: AdminSession
  let record: ChatValue
  let running: Int
  let syncing: Bool
  @ObservedObject var actions: AdminComputerActions
  private enum Access {
    case loading
    case readOnly
    case failed
    case editable(ChatValue)
  }

  @State private var access = Access.loading
  @State private var attempt = 0

  private var presence: String { AdminComputerWords.presence(record) }

  private var detail: String {
    var parts = [
      AdminComputerWords.os(record["platformFacts"]["platform"]["os"].text),
      AdminComputerWords.presenceLabel(presence)
    ]
    if !AdminComputerWords.connected(presence) {
      let ago = AdminComputerWords.ago(record["lastSeenAt"].text)
      parts.append(adminText("computersHome.table.lastSeen", ["when": ago]))
    }
    if running > 0 {
      parts.append(adminText("computersHome.table.running_\(adminComputerForm(running))", ["count": "\(running)"]))
    }
    if syncing { parts.append(adminText("computersHome.table.syncing")) }
    return parts.joined(separator: " · ")
  }

  private var summary: String {
    switch access {
    case .loading: adminText("computersHome.sharing.loading")
    case .readOnly: AdminComputerSharing.accessWords(session, record["viewerAccess"])
    case .failed: adminText("computersHome.sharing.loadFailed")
    case .editable(let sharing): AdminComputerSharing.summary(session, record["viewerAccess"], sharing)
    }
  }

  var body: some View {
    HStack(spacing: 0) {
      NessieListRow(
        record["label"].text, subtitle: detail, meta: summary,
        leading: .dot(AdminComputerWords.presenceTone(presence)), accessory: .chevron, subtitleLines: 3
      ) { session.open("/admin/computers/" + adminSegment(record.id)) }
      if case .failed = access {
        NessieButton(adminText("computersHome.sharing.retry"), variant: .plain, size: .compact) { attempt += 1 }
      } else if case .editable(let sharing) = access, actions.busy == nil {
        NessieMoreButton(items: choices(sharing))
      }
    }
    .task(id: "\(attempt):\(actions.revision)") { await read() }
  }

  private func choices(_ sharing: ChatValue) -> [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    let everyone = sharing["everyone"].yes
    let others = sharing["people"].items.filter { $0["userId"].text != sharing["ownerUserId"].text }
    let alone = !everyone && sharing["projects"].items.isEmpty && others.isEmpty
    if record["viewerAccess"]["kind"].text == "owner" {
      items.append(NessieMenuItem(id: "just-me", adminText("computersHome.sharing.justMe"), selected: alone) {
        if !alone { write { try await justMe(sharing) } }
      })
    }
    items.append(NessieMenuItem(
      id: "everyone", adminText("computersHome.access.team", ["team": session.viewer.teamName]),
      selected: everyone
    ) {
      if !everyone {
        write { try await AdminComputerSharing.change(session, record.id, ["kind": "team", "enabled": true]) }
      }
    })
    items.append(NessieMenuItem(id: "manage", adminText("computersHome.sharing.manage")) {
      session.open("/admin/computers/" + adminSegment(record.id) + "?tab=people")
    })
    return items
  }

  private func write(_ work: @escaping @MainActor () async throws -> Void) {
    actions.run(record.id, session, failure: adminText("computersHome.sharing.saveFailed"), work)
  }

  /// The team, every named person and every project come off, one write each, stopping at the first refusal.
  @MainActor private func justMe(_ sharing: ChatValue) async throws {
    if sharing["everyone"].yes {
      try await AdminComputerSharing.change(session, record.id, ["kind": "team", "enabled": false])
    }
    for person in sharing["people"].items where person["userId"].text != sharing["ownerUserId"].text {
      let change: [String: Any] = ["kind": "person", "userId": person["userId"].text, "role": NSNull()]
      try await AdminComputerSharing.change(session, record.id, change)
    }
    for project in sharing["projects"].items {
      let change: [String: Any] = ["kind": "project", "projectId": project["projectId"].text, "enabled": false]
      try await AdminComputerSharing.change(session, record.id, change)
    }
  }

  private func read() async {
    guard !session.viewer.teamID.isEmpty else {
      access = .readOnly
      return
    }
    access = .loading
    do {
      let sharing = try await AdminComputerSharing.read(session, record.id)
      guard !Task.isCancelled, session.active else { return }
      access = .editable(sharing)
    } catch {
      guard !Task.isCancelled, session.active else { return }
      access = (error as? ChatFailure)?.status == 403 ? .readOnly : .failed
    }
  }
}

/// The sharing read and its one write, and the words for who can use a computer.
enum AdminComputerSharing {
  static func read(_ session: AdminSession, _ id: String) async throws -> ChatValue {
    let sharing = try await session.get(adminComputerPath(id, "/sharing?teamId=" + adminQuery(session.viewer.teamID)))
    guard sharing["executorId"].text == id, sharing["teamId"].text == session.viewer.teamID else {
      throw URLError(.cannotParseResponse)
    }
    return sharing
  }

  static func change(_ session: AdminSession, _ id: String, _ change: [String: Any]) async throws {
    try await session.put(
      adminComputerPath(id, "/sharing"), ["teamId": session.viewer.teamID, "change": change])
  }

  static func accessWords(_ session: AdminSession, _ access: ChatValue) -> String {
    switch access["kind"].text {
    case "owner": return adminText("computersHome.access.yours")
    case "person":
      let name = access["owner"]["name"].text
      return adminText(
        "computersHome.access.person", ["name": name.isEmpty ? AdminComputerWords.unknownUser() : name])
    case "project":
      let name = access["projects"].items.first?["name"].text ?? ""
      return adminText(
        "computersHome.access.project",
        ["project": name.isEmpty ? adminText("computersHome.access.privateProject") : name])
    default: return adminText("computersHome.access.team", ["team": session.viewer.teamName])
    }
  }

  static func summary(_ session: AdminSession, _ access: ChatValue, _ sharing: ChatValue) -> String {
    if sharing["everyone"].yes {
      return adminText("computersHome.access.team", ["team": session.viewer.teamName])
    }
    let named = sharing["people"].items.filter { $0["userId"].text != sharing["ownerUserId"].text }.count
    let includesReader = ["owner", "person"].contains(access["kind"].text)
    let people = includesReader ? named : named + 1
    let projects = sharing["projects"].items.count
    if people == 0 && projects == 0 { return adminText("computersHome.sharing.onlyYou") }
    let peopleWords = adminText(
      "computersHome.sharing.people_\(adminComputerForm(people))", ["count": "\(people)"])
    let projectWords = adminText(
      "computersHome.sharing.projects_\(adminComputerForm(projects))", ["count": "\(projects)"])
    let both = people > 0 && projects > 0
    let pair = ["people": peopleWords, "projects": projectWords]
    var others = projects > 0 ? projectWords : peopleWords
    if both { others = adminText("computersHome.sharing.both", pair) }
    if !includesReader { return others }
    return both
      ? adminText("computersHome.sharing.youAndBoth", pair)
      : adminText("computersHome.sharing.youAnd", ["others": others])
  }
}
