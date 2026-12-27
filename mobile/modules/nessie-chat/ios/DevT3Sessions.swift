import NessieUI
import SwiftUI

enum DevT3SessionsModel {
  static func threadURL(environmentID: String, threadID: String) -> URL? {
    let environment = ClientsLink.segment(environmentID)
    let thread = ClientsLink.segment(threadID).replacingOccurrences(of: ".", with: "%2E")
    guard !environment.isEmpty, !thread.isEmpty else { return nil }
    return URL(string: "https://app.t3.codes/threads/\(environment)/\(thread)")
  }
}

/// Which kinds of session Dev lists on this install. Everything stays off until the server says otherwise.
struct DevFeatures<Content: View>: View {
  let api: ChatAPI
  @ViewBuilder let content: (_ otherSessions: Bool) -> Content
  @State private var features: ChatValue = .null

  var body: some View {
    let path = devRoot + "/features"
    let current = features != .null ? features : (DevSnapshots.shared.cachedSync(api, path) ?? .null)
    content(current["otherSessions"].yes)
      .task(id: ClientsGrant(api)) {
        if features == .null, let saved = DevSnapshots.shared.cachedSync(api, path) { features = saved }
        else if features == .null, let saved = await DevSnapshots.shared.read(api, path), !Task.isCancelled {
          features = saved
        }
        if let answer = try? await DevSnapshots.shared.fetch(api, path, forceNetwork: false), !Task.isCancelled {
          features = answer
        }
      }
  }
}

/// The coding sessions of one computer or of every one. T3 Code's are the list; what Codex, Claude
/// and terminals reported, and starting one of those, come with `otherSessions`.
struct DevCatalog: View {
  let api: ChatAPI
  let machine: String?
  let revision: Int
  let navigate: (String) -> Void
  @State private var filter = "all"
  @State private var changes = 0

  var body: some View {
    DevFeatures(api: api) { otherSessions in
      if otherSessions {
        if let machine { DevStart(api: api, machine: machine, navigate: navigate).id(machine) }
        sources
      }
      if !otherSessions || filter == "all" || filter == "t3" {
        DevRead(
          api: api, path: ClientsLink.api("/api/v1/executors/dev/machines/t3-sessions", ["executorId": machine]),
          loadingKey: "work.loading", errorKey: "work.loadError", revision: revision + changes,
          every: { data in
            data.items.contains { $0["enabled"].yes && $0["available"].yes &&
              ($0["snapshot"] == .null || $0["refreshing"].yes) } ? .seconds(3) : .seconds(10)
          },
        content: { data in
          DevThreads(api: api, lists: data.items, titled: !otherSessions, machine: machine, navigate: navigate) {
            changes += 1
          }
        })
      }
      if otherSessions, filter != "t3" {
        DevReportedSessions(api: api, machine: machine, source: filter, revision: revision, navigate: navigate)
          .id(filter)
      }
    }
  }

  private var sources: some View {
    Section {
      Picker(devText("executors.catalog.source"), selection: $filter) {
        ForEach(["all", "t3", "codex", "claude"], id: \.self) { source in
          Text(devText("executors.catalog.sources." + source)).tag(source)
        }
      }
      .pickerStyle(.segmented)
      .onChange(of: filter) { _, next in
        guard api.isAdminPage, machine == nil, next != (ChatPath.query(api.path, "source") ?? "all") else { return }
        navigate(next == "all" ? "/admin/computers/sessions" : "/admin/computers/sessions?source=" + next)
      }
      .onAppear {
        if let requested = ChatPath.query(api.path, "source"), ["all", "codex", "claude", "t3"].contains(requested) {
          filter = requested
        }
      }
    } header: { Text(devText("work.allSessions.title")) }
  }
}

private struct DevReportedSessions: View {
  let api: ChatAPI
  let machine: String?
  let source: String
  let revision: Int
  let navigate: (String) -> Void
  @State private var cursors: [String: [String]] = [:]

  private func path(_ provider: String? = nil, cursor: String? = nil) -> String {
    ClientsLink.api("/api/v1/executors/executor-sessions/catalog", [
      "source": source, "limit": "100", "executorId": machine, "pageSource": provider, "cursor": cursor
    ])
  }

  var body: some View {
    DevRead(api: api, path: path(), loadingKey: "work.loading", errorKey: "work.loadError",
            revision: revision) { data in
      let reported = data["sections"].items.filter { $0["availability"].text == "reported" }
      if source != "all" && reported.allSatisfy({ $0["rows"].items.isEmpty }) {
        NessieNotice(devText("executors.catalog.emptyReported"))
      }
      ForEach(reported, id: \.self) { section in
        let provider = section["source"].text
        if !section["rows"].items.isEmpty {
          Section {
            page(section, provider: provider, position: 0)
            ForEach(Array((cursors[provider] ?? []).enumerated()), id: \.element) { index, cursor in
              DevRead(api: api, path: path(provider, cursor: cursor), loadingKey: "work.loading",
                      errorKey: "work.loadError", revision: revision, every: { _ in nil }, content: { more in
                if let next = more["sections"].items.first(where: { $0["source"].text == provider }) {
                  page(next, provider: provider, position: index + 1)
                }
              })
            }
          } header: { Text(devWord("executors.catalog.sources", provider)) }
        }
      }
    }
  }

  @ViewBuilder private func page(_ section: ChatValue, provider: String, position: Int) -> some View {
    ForEach(DevReportedRow.ordered(section["rows"].items), id: \.self) { row in
      let machine = ClientsLink.segment(row["executorId"].text)
      let session = ClientsLink.segment(row["sessionId"].text)
      let waiting = DevReportedRow.standing(row, provider: provider)
      NessieListRow(
        row["title"].text,
        subtitle: devDetails(
          self.machine == nil ? row["executorLabel"].text : "",
          devWord("executors.catalog.sources", provider),
          devText(row["shared"].yes ? "executors.sessions.shared" : "executors.sessions.yours")),
        meta: DevTime.relative(row["updatedAt"].text), accessory: .pill(waiting.text, tone: waiting.tone),
        isEmphasized: row["pending"]["answerable"].yes && !row["shared"].yes
      ) {
        let target = api.isAdminPage ? "/admin/computers/\(machine)/sessions/\(session)" : "/dev/\(machine)/\(session)"
        navigate(target + "?source=" + ClientsLink.segment(provider))
      }
    }
    let cursor = section["nextCursor"].text
    if !cursor.isEmpty, position == (cursors[provider]?.count ?? 0), cursors[provider]?.contains(cursor) != true {
      NessieLoadMore(.more, title: devText("executors.catalog.more")) { cursors[provider, default: []].append(cursor) }
    }
  }
}

/// A session Codex or Claude reported: what it waits on, and the order the web lists them in.
private enum DevReportedRow {
  private static func finished(_ row: ChatValue) -> Bool {
    ["closed", "failed", "interrupted"].contains(row["status"].text)
  }

  private static func working(_ row: ChatValue) -> Bool {
    !finished(row) && (row["pending"] != .null || ["starting", "working"].contains(row["status"].text))
  }

  /// Waiting on the reader first, longest first; then what runs; then the rest, newest report first.
  static func ordered(_ rows: [ChatValue]) -> [ChatValue] {
    func rank(_ row: ChatValue) -> Int {
      if !working(row) { return 3 }
      if row["pending"] == .null { return 2 }
      return row["pending"]["answerable"].yes && !row["shared"].yes ? 0 : 1
    }
    return rows.sorted { left, right in
      let first = rank(left)
      let second = rank(right)
      if first != second { return first < second }
      if first < 2 { return left["pending"]["since"].text < right["pending"]["since"].text }
      return left["updatedAt"].text > right["updatedAt"].text
    }
  }

  static func standing(_ row: ChatValue, provider: String) -> (text: String, tone: NessieTone) {
    let pending = row["pending"]
    if pending != .null && !finished(row) {
      let program = devWord("executors.catalog.sources", provider)
      return pending["answerable"].yes
        ? (devText("row.pending." + pending["kind"].text), row["shared"].yes ? .neutral : .warning)
        : (devText("row.pendingElsewhere", ["program": program]), .neutral)
    }
    let status = row["status"].text
    let tones: [String: NessieTone] = [
      "failed": .danger, "interrupted": .warning, "waiting_for_input": .info, "working": .accent
    ]
    return (devText("statusSentences.session." + status + ".label"), tones[status] ?? .neutral)
  }
}

func devDetails(_ parts: String...) -> String {
  parts.filter { !$0.isEmpty }.joined(separator: " · ")
}
