import NessieUI
import SwiftUI

/// What a person narrowed the trail to. Days are the person's own days, sent as instants.
struct AdvancedAuditFilters: Equatable {
  var outcome = "all"
  var actor = ""
  var action = ""
  var place = ""
  var from: Date?
  var to: Date?

  init(_ query: [String: String] = [:]) {
    outcome = ["success", "denied", "error"].first { $0 == query["outcome"] } ?? "all"
    actor = query["actor"] ?? ""
    action = query["action"] ?? ""
    if let team = query["team"], !team.isEmpty {
      place = "team:" + team
    } else if let project = query["project"], !project.isEmpty {
      place = "project:" + project
    }
    from = Self.day(query["from"])
    to = Self.day(query["to"])
  }

  private static func day(_ raw: String?) -> Date? {
    let format = Date.ISO8601FormatStyle(timeZone: .current).year().month().day()
    return raw.flatMap { try? Date($0, strategy: format) }
  }

  var narrowed: Bool { self != AdvancedAuditFilters() }

  var query: [(String, String?)] {
    let start = from.map { Calendar.current.startOfDay(for: $0) }
    let end = to.flatMap { Calendar.current.dateInterval(of: .day, for: $0)?.end.addingTimeInterval(-0.001) }
    let format = Date.ISO8601FormatStyle(includingFractionalSeconds: true)
    return [
      ("action", action), ("actorId", actor), ("from", start?.formatted(format)),
      ("outcome", outcome == "all" ? nil : outcome), ("projectId", id("project:")), ("teamId", id("team:")),
      ("to", end?.formatted(format))
    ]
  }

  private func id(_ kind: String) -> String? {
    place.hasPrefix(kind) ? String(place.dropFirst(kind.count)) : nil
  }

  /// One list for every distinct set of filters.
  var key: String { advancedPath("", query) }
}

/// The machine words of the trail, said the way the rest of Nessie says them.
enum AdvancedAuditWords {
  private static let words = [
    "executor": "computer", "executors": "computers", "kb": "document", "mcp": "app",
    "organization": "organisation", "secret": "key", "secrets": "keys"
  ]

  static func action(_ code: String) -> String {
    if code == "site_agent.procedure_published" { return adminText("common.siteAgent.procedurePublished") }
    let sentence = code.split { $0 == "." || $0 == "_" }.map { words[String($0)] ?? String($0) }
      .joined(separator: " ")
    return sentence.isEmpty ? code : sentence.prefix(1).uppercased() + sentence.dropFirst()
  }

  static func outcome(_ code: String) -> (String, NessieTone) {
    switch code {
    case "success": return (adminText("operations.audit.succeeded"), .success)
    case "denied": return (adminText("operations.audit.refused"), .warning)
    case "error": return (adminText("operations.audit.failed"), .danger)
    default: return (code, .neutral)
    }
  }

  static func target(_ entry: ChatValue) -> String {
    let id = entry["resourceId"].text
    return entry["resourceType"].text + (id.isEmpty ? "" : ":" + String(id.prefix(8)))
  }
}

/// Everything the organisation’s trail holds, narrowed, checked and carried away.
struct AdvancedAudit: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var filters: AdvancedAuditFilters
  @State private var actors = AdvancedActors(people: [:], agents: [:])
  @State private var result: ChatValue?
  @State private var shared: CompanionFile?

  init(session: AdminSession, refresh: Int) {
    self.session = session
    self.refresh = refresh
    _filters = State(initialValue: AdvancedAuditFilters(session.query))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if session.viewer.isOwnerOrAdmin {
        AdvancedAuditControls(session: session, actors: actors, filters: $filters)
        checks
        entries
      } else {
        NessieEmptyState(adminText("common.adminAccessRequired"))
      }
    }
    .task(id: refresh) {
      if session.viewer.isOwnerOrAdmin { actors = await AdvancedActors.read(session) }
    }
    .sheet(item: $shared, onDismiss: { shared = nil }, content: { CompanionShareSheet(url: $0.url) })
  }

  @ViewBuilder private var checks: some View {
    AdvancedButton(
      actions.busy == "verify"
        ? adminText("operations.audit.verifying") : adminText("operations.audit.verifyIntegrity"),
      icon: .shieldCheck, loading: actions.busy == "verify"
    ) { verify() }
    AdvancedButton(
      actions.busy == "export" ? adminText("operations.audit.exporting") : adminText("operations.audit.export"),
      icon: .download, loading: actions.busy == "export"
    ) { export() }
    AdvancedOutcome(actions: actions)
    if let result { AdvancedAuditResult(session: session, result: result) }
  }

  private func verify() {
    result = nil
    actions.run("verify", saying: adminText("operations.audit.integrityError"), exactly: true) {
      result = try await session.get("/api/v1/workflows/audit-log/verify")
    }
  }

  private func export() {
    let path = advancedPath("/api/v1/workflows/audit-log/export", filters.query)
    actions.run("export", saying: adminText("operations.audit.exportError"), exactly: true) {
      let day = Date().formatted(Date.ISO8601FormatStyle(timeZone: .current).year().month().day())
      let file = try CompanionFile.destination(name: "audit-log-" + day + ".csv")
      do {
        try await session.api.download(path, to: file.url)
        shared = file
      } catch {
        file.remove()
        throw error
      }
    }
  }

  private var entries: some View {
    AdvancedServerPages(
      session: session, path: "/api/v1/workflows/audit-log", query: filters.query, version: refresh,
      failure: adminText("operations.audit.loadFailed")
    ) { rows in
      if rows.isEmpty {
        NessieEmptyState(
          filters.narrowed
            ? adminText("operations.audit.nothingMatches") : adminText("operations.audit.nothingRecorded"))
      } else {
        NessieSection(adminText("operations.audit.events")) {
          ForEach(rows.map { AdvancedKeyed(id: $0.id, item: $0) }) { row(for: $0.item) }
        }
      }
    }
    .id(filters.key)
  }

  private func row(for entry: ChatValue) -> some View {
    let outcome = AdvancedAuditWords.outcome(entry["outcome"].text)
    let who = actors.name(entry["actorType"].text, entry["actorId"].text)
    return NessieListRow(
      AdvancedAuditWords.action(entry["action"].text),
      subtitle: who + " → " + AdvancedAuditWords.target(entry) + "\n"
        + AdvancedCopy.dateTime(entry["createdAt"].text),
      accessory: .pill(outcome.0, tone: outcome.1), subtitleLines: 3
    ) { session.open("/admin/security/audit/" + advancedSegment(entry.id)) }
  }
}

/// Who, what, whether it worked, where and when: every choice is something the trail really holds.
private struct AdvancedAuditControls: View {
  let session: AdminSession
  let actors: AdvancedActors
  @Binding var filters: AdvancedAuditFilters
  @State private var people = [String]()
  @State private var codes = [String]()
  @State private var places = [NessieOption<String>]()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieChipStrip {
        ForEach(["all", "success", "denied", "error"], id: \.self) { outcome in
          NessieChip(
            outcome == "all" ? adminText("operations.audit.all") : AdvancedAuditWords.outcome(outcome).0,
            isSelected: filters.outcome == outcome
          ) { filters.outcome = outcome }
        }
      }
      AdvancedChoice(
        label: adminText("operations.audit.who"), selection: $filters.actor,
        options: [NessieOption("", adminText("operations.audit.anyone"))]
          + held(people, filters.actor).map { NessieOption($0, actors.name("service", $0)) })
      AdvancedChoice(
        label: adminText("operations.audit.what"), selection: $filters.action,
        options: [NessieOption("", adminText("operations.audit.anyAction"))]
          + held(codes, filters.action).map { NessieOption($0, AdvancedAuditWords.action($0)) }
          .sorted { $0.title.localizedCompare($1.title) == .orderedAscending })
      AdvancedChoice(
        label: adminText("operations.audit.where"), selection: $filters.place,
        options: [NessieOption("", adminText("operations.audit.anywhere"))] + places)
      day(adminText("operations.audit.from"), \.from)
      day(adminText("operations.audit.to"), \.to)
      if filters.narrowed {
        AdvancedButton(adminText("operations.audit.clearFilters"), variant: .plain) {
          filters = AdvancedAuditFilters()
        }
      }
    }
    .task { await read() }
  }

  private func held(_ known: [String], _ chosen: String) -> [String] {
    chosen.isEmpty || known.contains(chosen) ? known : [chosen] + known
  }

  private func day(_ label: String, _ field: WritableKeyPath<AdvancedAuditFilters, Date?>) -> some View {
    NessieSection {
      NessieSwitchRow(label, isOn: Binding(
        get: { filters[keyPath: field] != nil }, set: { filters[keyPath: field] = $0 ? Date() : nil }))
      if let date = filters[keyPath: field] {
        NessieDateField(label, selection: Binding(get: { date }, set: { choose($0, field) }))
      }
    }
  }

  /// The first day never passes the last one.
  private func choose(_ day: Date, _ field: WritableKeyPath<AdvancedAuditFilters, Date?>) {
    if field == \.from, let last = filters.to {
      filters.from = min(day, last)
    } else if field == \.to, let first = filters.from {
      filters.to = max(day, first)
    } else {
      filters[keyPath: field] = day
    }
  }

  private func read() async {
    let base = "/api/v1/workflows/audit-log/summary?groupBy="
    async let whom = try? session.get(base + "actorId")
    async let what = try? session.get(base + "action")
    async let teams = try? session.get("/api/v1/identity/teams")
    async let projects = try? session.get("/api/v1/tasks/projects")
    people = Array((await whom?["entries"].items ?? []).map { $0["key"].text }.prefix(100))
    codes = (await what?["entries"].items ?? []).map { $0["key"].text }
    let group = adminText("operations.audit.team") + " · "
    // The trail is the selected team's, so it is the only team an entry can be in.
    let own = (await teams?.items ?? []).filter { $0.id == session.viewer.teamID }
      .map { NessieOption("team:" + $0.id, group + $0["name"].text) }
    let work = adminText("operations.audit.projects") + " · "
    let all = (await projects?.items ?? []).map { NessieOption("project:" + $0.id, work + $0["name"].text) }
    places = own + all
  }
}

/// The answer of a check, in a sentence. Entries older than the check are counted and said, never folded in.
private struct AdvancedAuditResult: View {
  let session: AdminSession
  let result: ChatValue

  private var checked: Int { Int(result["checkedCount"].advancedNumber ?? 0) }
  private var older: Int { Int(result["unchainedCount"].advancedNumber ?? 0) }
  private var broken: ChatValue { result["firstBreak"] }

  var body: some View {
    AdvancedNotice(([sentence] + details).joined(separator: "\n"), tone: tone)
    if !result["valid"].yes, !broken.id.isEmpty {
      AdvancedButton(adminText("operations.audit.openEntry")) {
        session.open("/admin/security/audit/" + advancedSegment(broken.id))
      }
    }
  }

  private var tone: NessieTone {
    guard result["valid"].yes else { return .danger }
    return checked == 0 ? .info : .success
  }

  private func entries(_ count: Int) -> String {
    AdvancedCopy.adminCount(
      "operations.audit.verification.entries", count, ["formattedCount": AdvancedCopy.number(Double(count))])
  }

  private var sentence: String {
    if result["valid"].yes {
      if checked > 0 {
        return AdvancedCopy.adminCount(
          "operations.audit.verification.verified", checked, ["entries": entries(checked)])
      }
      return older > 0
        ? adminText("operations.audit.verification.noneCheckable", ["entries": entries(older)])
        : adminText("operations.audit.verification.noneToVerify")
    }
    // A break with no id is in an entry this team cannot open, so it is never called "this one".
    if !broken["reason"].text.isEmpty, broken.id.isEmpty {
      return adminText("operations.audit.verification.otherTeam")
    }
    let reason = broken["reason"].text
    return ["broken_link", "entry_hash_mismatch", "unexpected_prev_hash"].contains(reason)
      ? adminText("operations.audit.verification.breaks." + reason)
      : adminText("operations.audit.verification.trailMismatch")
  }

  private var details: [String] {
    var lines = [String]()
    if !result["valid"].yes {
      lines.append(checked > 0
        ? AdvancedCopy.adminCount(
          "operations.audit.verification.intact", checked, ["entries": entries(checked)])
        : adminText("operations.audit.verification.noneIntact"))
    }
    if older > 0 && !(result["valid"].yes && checked == 0) {
      lines.append(adminText("operations.audit.verification.olderNote", ["entries": entries(older)]))
    }
    return lines
  }
}
