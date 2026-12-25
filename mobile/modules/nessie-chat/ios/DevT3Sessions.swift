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
        if let machine { DevStart(api: api, machine: machine, navigate: navigate) }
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
          DevThreads(api: api, lists: data.items, titled: !otherSessions, navigate: navigate) { changes += 1 }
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
        guard api.isAdminPage, next != (ChatPath.query(api.path, "source") ?? "all") else { return }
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
      ForEach(data["sections"].items.filter { $0["availability"].text == "reported" }, id: \.self) { section in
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
    ForEach(section["rows"].items, id: \.self) { row in
      let machine = ClientsLink.segment(row["executorId"].text)
      let session = ClientsLink.segment(row["sessionId"].text)
      NessieListRow(row["title"].text, subtitle: devDetails(row["executorLabel"].text, row["model"].text),
                    meta: DevTime.relative(row["updatedAt"].text), accessory: .chevron) {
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

func devDetails(_ parts: String...) -> String {
  parts.filter { !$0.isEmpty }.joined(separator: " · ")
}

private struct DevThread: Identifiable {
  let computer: ChatValue
  let row: ChatValue
  var id: String { path }
  var path: String {
    "/dev/t3/" + ClientsLink.segment(computer["executorId"].text) + "/" + ClientsLink.segment(row.id)
  }
  var title: String { row["title"].text.isEmpty ? devText("executors.localT3.untitled") : row["title"].text }
  var section: String {
    if row["archived"].yes || row["section"].text == "archived" { return "archived" }
    if row["settled"].yes || row["section"].text == "settled" { return "settled" }
    if row["snoozed"].yes || row["section"].text == "snoozed" { return "snoozed" }
    if row["pinned"].yes || row["section"].text == "pinned" { return "pinned" }
    if row["running"].yes || row["section"].text == "working" { return "working" }
    let group = row["group"]
    return group["name"].text.isEmpty ? "active" : "group:" + (group.id.isEmpty ? group["name"].text : group.id)
  }
}

private struct DevThreads: View {
  let api: ChatAPI
  let lists: [ChatValue]
  /// These are the only sessions on the page, so they carry its heading.
  let titled: Bool
  let navigate: (String) -> Void
  let refresh: () -> Void
  @State private var folded: Set<String> = ["archived", "settled", "snoozed"]
  @State private var limits: [String: Int] = [:]

  private var threads: [DevThread] {
    var seen = Set<String>()
    return lists.filter {
      $0["enabled"].yes && !$0["serviceOnly"].yes && !$0["executorId"].text.isEmpty
    }.flatMap { list in
      list["snapshot"]["rows"].items.filter { !$0.id.isEmpty }.map { DevThread(computer: list, row: $0) }
    }.sorted { $0.row["updatedAt"].text > $1.row["updatedAt"].text }.filter { seen.insert($0.id).inserted }
  }

  /// Why there is no row to show, most useful reason first.
  private var emptyKey: String {
    let shown = lists.filter { $0["enabled"].yes && !$0["serviceOnly"].yes }
    if shown.isEmpty { return lists.contains { $0["enabled"].yes } ? "executors.localT3.serviceOnly" : "nav.t3Off" }
    let answering = shown.filter { $0["available"].yes }
    if answering.contains(where: { $0["snapshot"] == .null }) { return "executors.localT3.waiting" }
    return answering.isEmpty ? "executors.localT3.paused" : "executors.localT3.empty"
  }

  private func label(_ key: String, _ first: DevThread) -> String {
    switch key {
    case "pinned", "archived": return devText("t3Organize." + key)
    case "working", "snoozed", "settled": return devText("t3Session.shelves." + key)
    case "active": return devText("executors.catalog.sources.t3")
    default: return first.row["group"]["name"].text
    }
  }

  var body: some View {
    let threads = self.threads
    if titled {
      Section {
        if threads.isEmpty { NessieNotice(devText(emptyKey)) }
      } header: { Text(devText("nav.t3Sessions")) }
    }
    let groups = Dictionary(grouping: threads, by: \.section)
    let named = groups.keys.filter { $0.hasPrefix("group:") }.sorted()
    let keys = ["pinned", "active", "working"] + named + ["snoozed", "settled", "archived"]
    ForEach(keys, id: \.self) { key in
      if let rows = groups[key], let first = rows.first {
        Section {
          if !folded.contains(key) {
            let limit = limits[key] ?? 50
            ForEach(rows.prefix(limit)) { item in
              DevCatalogRow(api: api, item: item, navigate: navigate, refresh: refresh)
            }
            if rows.count > limit {
              NessieLoadMore(.more, title: devText("executors.catalog.more")) { limits[key] = limit + 50 }
            }
          }
        } header: {
          NessieButton(label(key, first) + " · " + String(rows.count)) {
            if !folded.insert(key).inserted { folded.remove(key) }
          }
        }
      }
    }
  }
}

private struct DevCatalogRow: View {
  let api: ChatAPI
  let item: DevThread
  let navigate: (String) -> Void
  let refresh: () -> Void
  @State private var problem: String?

  var body: some View {
    let row = item.row
    let info = devDetails(item.computer["label"].text, row["projectTitle"].text, row["branch"].text,
                          row["provider"].text, row["model"].text)
    let status = row["status"].text
    let meta = ["working", "approval", "input", "failed", "waiting", "action"].contains(status)
      ? devWord("t3Session.status", status) : DevTime.relative(row["updatedAt"].text)
    NessieListRow(item.title, subtitle: info, meta: meta, accessory: .chevron,
                  isEmphasized: status == "approval" || status == "input") { navigate(item.path) }
      .contextMenu {
        if row["canOrganize"].yes {
          ForEach(devOrganizeActions(row), id: \.self) { action in
            Button(devOrganizeTitle(action)) {
              Task {
                do {
                  let machine = ClientsLink.segment(item.computer["executorId"].text)
                  try await devOrganize(api, path: "/api/v1/executors/" + machine
                    + "/t3-sessions/" + ClientsLink.segment(row.id), action: action)
                  problem = nil
                } catch { problem = devText("t3Organize.unknown.body") }
                refresh()
              }
            }
          }
        }
      }
    if let problem { NessieNotice(problem, tone: .warning) }
  }
}

func devOrganizeActions(_ row: ChatValue) -> [String] {
  if row["archived"].yes { return ["unarchive"] }
  var actions = [row["pinned"].yes ? "unpin" : "pin", row["snoozed"].yes ? "unsnooze" : "snooze"]
  if !row["running"].yes {
    actions.append(row["settled"].yes ? "unsettle" : "settle")
    if row["supportsArchive"].yes { actions.append("archive") }
  }
  if row["group"] != .null { actions.append("ungroup") }
  return actions
}

func devOrganizeTitle(_ action: String) -> String {
  let key = ["unarchive": "restore", "unsnooze": "wake", "snooze": "snoozeIn3Hours", "ungroup": "clearGroup"]
  return devWord("t3Organize", key[action] ?? action)
}

func devOrganize(_ api: ChatAPI, path: String, action: String, name: String? = nil) async throws {
  var body = ["action": action]
  if action == "snooze" { body["snoozedUntil"] = DevTime.stamp(Date().addingTimeInterval(10_800)) }
  if let name { body["name"] = name }
  let result = try await api.get(path + "/organize", "POST", body)
  guard result["ok"].yes else { throw ChatFailure(message: devText("t3Organize.unknown.body")) }
}
