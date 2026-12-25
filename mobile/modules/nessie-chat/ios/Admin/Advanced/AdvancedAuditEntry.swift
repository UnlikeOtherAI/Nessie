import NessieUI
import SwiftUI

/// One record of the trail: what happened, exactly as it was written, and the way to what belongs with it.
struct AdvancedAuditEntry: View {
  let session: AdminSession
  let id: String
  @State private var version = 0
  @State private var name: String?

  private struct Found {
    let entry: ChatValue
    let actors: AdvancedActors
    let team: String
    let project: String
  }

  var body: some View {
    AdminScreen(
      title: name ?? adminText("operations.audit.title"), path: session.route.path, onRefresh: { version += 1 }
    ) {
      if session.viewer.isOwnerOrAdmin {
        AdvancedRead(
          key: id, version: version, failure: adminText("operations.audit.entryLoadFailed"),
          load: { try await read() }, content: { found in details(found) })
      } else {
        NessieEmptyState(adminText("common.adminAccessRequired"))
      }
    }
  }

  private func read() async throws -> Found {
    let entry = try await session.get("/api/v1/workflows/audit-log/" + advancedSegment(id))
    name = AdvancedAuditWords.action(entry["action"].text)
    async let actors = AdvancedActors.read(session)
    async let team = title(entry["teamId"].text, "/api/v1/identity/teams")
    async let project = title(entry["projectId"].text, "/api/v1/tasks/projects")
    return await Found(entry: entry, actors: actors, team: team, project: project)
  }

  private func title(_ id: String, _ path: String) async -> String {
    guard !id.isEmpty else { return "" }
    let known = try? await session.get(path)
    return known?.items.first { $0.id == id }?["name"].text.advancedFilled ?? id
  }

  @ViewBuilder private func details(_ found: Found) -> some View {
    let entry = found.entry
    let who = found.actors.name(entry["actorType"].text, entry["actorId"].text)
    let action = AdvancedAuditWords.action(entry["action"].text)
    NessieSection(adminText("operations.audit.whatHappened")) {
      ForEach(facts(found, who: who, action: action)) { NessieValueRow($0.id, value: $0.item) }
    }
    if !entry["metadata"].advancedFields.isEmpty {
      NessieSectionHeader(adminText("operations.audit.details"))
      ForEach(metadata(entry)) { AdvancedCopyField(label: $0.id, value: $0.item) }
    }
    NessieSectionHeader(adminText("operations.audit.theRecord"))
    ForEach(record(entry)) { AdvancedCopyField(label: $0.id, value: $0.item) }
    NessieSection(adminText("operations.audit.related")) {
      NessieListRow(
        adminText("operations.audit.everythingNameDid", ["name": who]), accessory: .chevron, titleLines: 3
      ) { trail("actor", entry["actorId"].text) }
      NessieListRow(
        adminText("operations.audit.everyActionEntry", ["action": action]), accessory: .chevron, titleLines: 3
      ) { trail("action", entry["action"].text) }
    }
  }

  private func trail(_ filter: String, _ value: String) {
    session.open(advancedPath("/admin/security", [("tab", "audit"), (filter, value)]))
  }

  private func filled(_ rows: [(String, String)]) -> [AdvancedKeyed<String>] {
    rows.filter { !$0.1.isEmpty }.map { AdvancedKeyed(id: $0.0, item: $0.1) }
  }

  private func facts(_ found: Found, who: String, action: String) -> [AdvancedKeyed<String>] {
    let entry = found.entry
    let target = [entry["resourceType"].text, entry["resourceId"].text].filter { !$0.isEmpty }
    return filled([
      (adminText("operations.audit.when"), AdvancedCopy.dateTime(entry["createdAt"].text)),
      (adminText("operations.audit.who"), who + " · " + AdvancedActors.kind(entry["actorType"].text)),
      (adminText("operations.audit.what"), action),
      (adminText("operations.audit.outcomeLabel"), AdvancedAuditWords.outcome(entry["outcome"].text).0),
      (adminText("operations.audit.why"), entry["reason"].text),
      (adminText("operations.audit.record"), target.joined(separator: " ")),
      (adminText("operations.audit.team"), found.team),
      (adminText("operations.audit.project"), found.project),
      (adminText("operations.audit.conversation"), entry["channelId"].text)
    ])
  }

  private func record(_ entry: ChatValue) -> [AdvancedKeyed<String>] {
    filled([
      (adminText("operations.audit.actionCode"), entry["action"].text),
      (adminText("operations.audit.actor"), entry["actorType"].text + " " + entry["actorId"].text),
      (adminText("operations.audit.request"), entry["requestId"].text),
      (adminText("operations.audit.ipAddress"), entry["ipAddress"].text),
      (adminText("operations.audit.browserOrApp"), entry["userAgent"].text),
      (adminText("operations.audit.entry"), entry.id)
    ])
  }

  private func metadata(_ entry: ChatValue) -> [AdvancedKeyed<String>] {
    entry["metadata"].advancedFields.sorted { $0.key < $1.key }.map { field in
      AdvancedKeyed(id: field.key, item: field.value.advancedReadable)
    }
  }
}

extension ChatValue {
  /// Text as it is; anything else as the record keeps it.
  var advancedReadable: String {
    if case .string(let text) = self { return text }
    let options: JSONSerialization.WritingOptions = [.prettyPrinted, .sortedKeys, .fragmentsAllowed]
    guard let data = try? JSONSerialization.data(withJSONObject: advancedJSON, options: options) else { return "" }
    return String(bytes: data, encoding: .utf8) ?? ""
  }
}
