import NessieUI
import SwiftUI

/// One T3 Code session in a list: which computer has it, where it belongs and how it stands.
private struct DevThread: Identifiable {
  let computer: ChatValue
  let row: ChatValue
  var id: String { (computer["snapshot"]["environmentId"].text) + "/" + row.id }
  var path: String {
    "/dev/t3/" + ClientsLink.segment(computer["executorId"].text) + "/" + ClientsLink.segment(row.id)
  }
  var title: String { row["title"].text.isEmpty ? devText("executors.localT3.untitled") : row["title"].text }
  var status: String {
    let status = row["status"].text
    return status.isEmpty ? (row["running"].yes ? "working" : "ready") : status
  }
  var needsYou: Bool { ["approval", "input", "action", "request"].contains(status) }
  var activity: String { row["activityAt"].text.isEmpty ? row["updatedAt"].text : row["activityAt"].text }
  var snoozedUntil: Date? { DevTime.date(row["snoozedUntil"].text).flatMap { $0 > Date() ? $0 : nil } }
  /// The same order of tests as the web's shelves.
  var section: String {
    if row["archived"].yes || !row["archivedAt"].text.isEmpty || row["section"].text == "archived" { return "archived" }
    if snoozedUntil != nil { return "snoozed" }
    let settled = row["settled"] == .null
      ? !row["settledAt"].text.isEmpty || row["section"].text == "settled" : row["settled"].yes
    if settled { return "settled" }
    let pinned = row["pinned"] == .null
      ? !row["pinnedAt"].text.isEmpty || row["section"].text == "pinned" : row["pinned"].yes
    if pinned { return "pinned" }
    if row["running"].yes || row["section"].text == "working" { return "working" }
    return ["working", "preparing", "waiting"].contains(status) ? "working" : "active"
  }
  var groupKey: String {
    let group = row["group"]
    if !group.id.isEmpty { return "id:" + group.id }
    return group["name"].text.isEmpty ? "" : "name:" + group["name"].text.lowercased()
  }

  /// Pinned first, then active, then working; then the order the person set, then the newest activity.
  static func open(_ left: DevThread, _ right: DevThread) -> Bool {
    let ranks = ["pinned": 0, "active": 1, "working": 2]
    let first = ranks[left.section] ?? 3
    let second = ranks[right.section] ?? 3
    if first != second { return first < second }
    if left.section == "pinned", left.row["pinnedAt"].text != right.row["pinnedAt"].text {
      return left.row["pinnedAt"].text > right.row["pinnedAt"].text
    }
    let key = left.row["activeOrderKey"].text
    let other = right.row["activeOrderKey"].text
    if key != other { return other.isEmpty || (!key.isEmpty && key < other) }
    if left.activity != right.activity { return left.activity > right.activity }
    return left.row["updatedAt"].text > right.row["updatedAt"].text
  }
}

private struct DevShelf: Identifiable {
  let id: String
  /// Nil for the unlabelled list of active sessions.
  let title: String?
  let rows: [DevThread]
  var startsOpen = true
  var paged = false
  var slim = false
  var inGroup = false
  /// A group, or the sessions beside the groups. Its fold is remembered, and a closed one still shows who waits.
  var folds: Bool { inGroup || id == "loose" }
}

/// The source rows rarely change between polls. Reuse the grouping and sorting until the
/// rows, locale or next snooze deadline changes.
private final class DevShelfProjection {
  private var lists: [ChatValue]?
  private var locale: Locale?
  private var expires = Date.distantPast
  private var projected: [DevShelf] = []

  func shelves(for lists: [ChatValue], build: () -> [DevShelf]) -> [DevShelf] {
    let locale = chatLocale()
    if self.lists != lists || self.locale != locale || expires <= Date() {
      self.lists = lists
      self.locale = locale
      projected = build()
      expires = projected.first(where: { $0.id == "snoozed" })?.rows.first?.snoozedUntil ?? .distantFuture
    }
    return projected
  }
}

struct DevThreads: View {
  let api: ChatAPI
  let lists: [ChatValue]
  /// These are the only sessions on the page, so they carry its heading.
  let titled: Bool
  /// The one computer the list is about, or nil for all of them.
  let machine: String?
  let navigate: (String) -> Void
  let refresh: () -> Void
  var ownsDiscover = true
  @State private var projection = DevShelfProjection()
  @State private var shelfChoices: [String: Bool] = [:]
  @State private var limits: [String: Int] = [:]
  /// The groups each person folded or opened here. Before that, what they left on this device counts.
  @State private var closedHere: [String: [String]] = [:]

  private var threads: [DevThread] {
    var seen = Set<String>()
    return lists.filter {
      $0["enabled"].yes && !$0["serviceOnly"].yes && !$0["executorId"].text.isEmpty
    }.flatMap { list in
      list["snapshot"]["rows"].items.filter { !$0.id.isEmpty }.map { DevThread(computer: list, row: $0) }
    }.sorted { $0.row["updatedAt"].text > $1.row["updatedAt"].text }.filter { seen.insert($0.id).inserted }
  }

  private var closedKey: String { PersonStore.key("dev.t3-closed-groups", user: api.userID) }
  private var closed: [String] { closedHere[closedKey] ?? UserDefaults.standard.stringArray(forKey: closedKey) ?? [] }

  private func isOpen(_ shelf: DevShelf) -> Bool {
    shelf.folds ? !closed.contains(shelf.id) : shelfChoices[shelf.id] ?? shelf.startsOpen
  }

  private func toggle(_ shelf: DevShelf) {
    let open = !isOpen(shelf)
    guard shelf.folds else { shelfChoices[shelf.id] = open; return }
    // Groups come and go with projects. The oldest choices leave first.
    let next = Array((closed.filter { $0 != shelf.id } + (open ? [] : [shelf.id])).suffix(200))
    closedHere[closedKey] = next
    UserDefaults.standard.set(next, forKey: closedKey)
  }

  /// Why there is no row to show, most useful reason first.
  private var emptyKey: String {
    if machine != nil && lists.isEmpty { return "executors.localT3.empty" }
    let shown = lists.filter { $0["enabled"].yes && !$0["serviceOnly"].yes }
    if shown.isEmpty { return lists.contains { $0["enabled"].yes } ? "executors.localT3.serviceOnly" : "nav.t3Off" }
    let answering = shown.filter { $0["available"].yes }
    if answering.contains(where: { $0["snapshot"] == .null }) { return "executors.localT3.waiting" }
    return answering.isEmpty ? "executors.localT3.paused" : "executors.localT3.empty"
  }

  /// Turning T3 sessions on, its projects and the retained import live on the computer's Admin page.
  @ViewBuilder private func doorway(empty: Bool) -> some View {
    let more = lists.contains { $0["enabled"].yes && $0["snapshot"]["more"].yes }
    if machine != nil || empty || more {
      if more { DevNote(text: devText("executors.localT3.more")) }
      let target = machine.map { "/admin/computers/" + ClientsLink.segment($0) + "?tab=sessions" }
        ?? "/admin/computers/sessions"
      if let machine, let list = lists.first(where: { $0["executorId"].text == machine }), !list["enabled"].yes {
        NessieButton(devText("executors.localT3.show"), variant: .plain, size: .compact) { navigate(target) }
      }
      if ownsDiscover {
        NessieButton(devText("executors.retainedImport.discover"), variant: .plain, size: .compact) { navigate(target) }
      }
    }
  }

  private func shelves(_ threads: [DevThread]) -> [DevShelf] {
    let open = threads.filter { ["pinned", "active", "working"].contains($0.section) }
    let locale = chatLocale()
    let grouped = Dictionary(grouping: open.filter { !$0.groupKey.isEmpty }, by: \.groupKey).map { key, rows in
      DevShelf(id: key, title: rows[0].row["group"]["name"].text, rows: rows.sorted(by: DevThread.open), inGroup: true)
    }.sorted { left, right in
      let first = left.rows.contains(where: \.needsYou)
      if first != right.rows.contains(where: \.needsYou) { return first }
      let order = (left.title ?? "").compare(right.title ?? "", locale: locale)
      return order == .orderedSame ? left.id < right.id : order == .orderedAscending
    }
    var result = grouped
    if grouped.isEmpty {
      result.append(DevShelf(
        id: "active", title: nil, rows: open.filter { $0.section != "working" }.sorted(by: DevThread.open)))
      result.append(DevShelf(
        id: "working", title: devText("t3Session.shelves.working"),
        rows: open.filter { $0.section == "working" }.sorted { $0.activity > $1.activity }))
    } else {
      result.append(DevShelf(
        id: "loose", title: devText("t3Organize.noGroup"),
        rows: open.filter { $0.groupKey.isEmpty }.sorted(by: DevThread.open)))
    }
    let snoozed = threads.filter { $0.section == "snoozed" }
    result.append(DevShelf(
      id: "snoozed", title: devText("t3Session.shelves.snoozed"),
      rows: snoozed.sorted { $0.row["snoozedUntil"].text < $1.row["snoozedUntil"].text }, startsOpen: false))
    let settled = threads.filter { $0.section == "settled" }.sorted {
      let first = $0.row["settledAt"].text.isEmpty ? $0.activity : $0.row["settledAt"].text
      let second = $1.row["settledAt"].text.isEmpty ? $1.activity : $1.row["settledAt"].text
      return first > second
    }
    result.append(DevShelf(
      id: "settled", title: devText("sections.settled"), rows: settled,
      startsOpen: open.isEmpty && snoozed.isEmpty, paged: true, slim: true))
    let archived = threads.filter { $0.section == "archived" }.sorted {
      let first = $0.row["archivedAt"].text.isEmpty ? $0.row["updatedAt"].text : $0.row["archivedAt"].text
      let second = $1.row["archivedAt"].text.isEmpty ? $1.row["updatedAt"].text : $1.row["archivedAt"].text
      return first > second
    }
    result.append(DevShelf(
      id: "archived", title: devText("t3Organize.archived"), rows: archived,
      startsOpen: false, paged: true, slim: true))
    return result.filter { !$0.rows.isEmpty }
  }

  var body: some View {
    let shelves = projection.shelves(for: lists) { self.shelves(threads) }
    let groups = devKnownGroups(lists)
    if titled || shelves.isEmpty {
      Section {
        if shelves.isEmpty { NessieNotice(devText(emptyKey)) }
      } header: {
        if titled { Text(devText("nav.t3Sessions")) }
      }
    }
    Section { doorway(empty: shelves.isEmpty) }
    ForEach(shelves) { shelf in
      let open = isOpen(shelf)
      let limit = shelf.paged ? limits[shelf.id] ?? 15 : shelf.rows.count
      let shown = open ? Array(shelf.rows.prefix(limit)) : shelf.folds ? shelf.rows.filter(\.needsYou) : []
      Section {
        ForEach(shown) { item in
          DevCatalogRow(api: api, item: item, groups: groups, slim: shelf.slim, inGroup: shelf.inGroup,
                        navigate: navigate, refresh: refresh)
        }
        if open, shelf.rows.count > limit {
          NessieLoadMore(.more, title: devText("t3Session.shelves.showMore",
                                               ["count": String(min(15, shelf.rows.count - limit))])) {
            limits[shelf.id] = limit + 15
          }
        }
      } header: {
        if let title = shelf.title {
          let waiting = shelf.rows.filter(\.needsYou).count
          NessieButton(devDetails(
            title + " (" + String(shelf.rows.count) + ")",
            !open && waiting > 0 ? devCount("t3Organize.needsYou", waiting) : ""
          )) { toggle(shelf) }
        }
      }
    }
  }
}

func devT3Status(_ status: String, startedAt: String) -> String {
  let phases = ["approval", "input", "action", "request", "preparing", "working",
                "waiting", "failed", "limited", "done", "woke"]
  guard phases.contains(status) else { return "" }
  var text = devText("t3Session.status." + status)
  if status == "working", let started = DevTime.date(startedAt) {
    let seconds = max(0, Int(Date().timeIntervalSince(started)))
    let minutes = seconds / 60
    text += " " + (seconds < 60 ? "\(seconds)s" : minutes < 60 ? "\(minutes)m"
      : minutes % 60 == 0 ? "\(minutes / 60)h" : "\(minutes / 60)h \(minutes % 60)m")
  }
  return text
}

private struct DevCatalogRow: View {
  let api: ChatAPI
  let item: DevThread
  let groups: [ChatValue]
  let slim: Bool
  let inGroup: Bool
  let navigate: (String) -> Void
  let refresh: () -> Void

  private var state: String {
    guard !slim, item.snoozedUntil == nil else { return "" }
    return devT3Status(item.status, startedAt: item.row["workingStartedAt"].text)
  }

  private var when: String {
    guard let wake = item.snoozedUntil else { return DevTime.relative(item.activity) }
    let far = wake.timeIntervalSinceNow >= 7 * 86_400
    let style = Date.FormatStyle(locale: chatLocale())
    let shown = far ? style.day().month(.abbreviated).year().hour().minute()
      : style.weekday(.abbreviated).hour().minute()
    return devText("t3Organize.until", ["when": wake.formatted(shown)])
  }

  var body: some View {
    let row = item.row
    let icon = row["projectIcon"]
    let glyph = [icon["emoji"], icon["text"], row["projectMonogram"]].map(\.text).first { !$0.isEmpty }
    let color = [icon["color"], row["projectColor"]].map(\.text).first { !$0.isEmpty } ?? "auto"
    let group = inGroup ? "" : row["group"]["name"].text
    let pulls = row["pullRequestCount"].count
    HStack(spacing: NessieSpace.s0) {
      Button { navigate(item.path) } label: {
        DevT3ThreadLabel(
          title: item.title, project: row["projectTitle"].text, glyph: glyph,
          projectColor: icon["kind"].text == "emoji" ? nil : color,
          computer: devDetails(item.computer["label"].text, group), provider: row["provider"].text,
          time: state.isEmpty ? when : DevTime.relative(item.activity), status: state, phase: item.status,
          pulls: pulls > 0 ? String(pulls) : "", pinned: item.section == "pinned" ? devText("t3Organize.pinned") : "",
          emphasized: item.needsYou)
      }.buttonStyle(.nessiePressable)
      if item.row["canOrganize"].yes {
        DevOrganizeMenu(
          api: api,
          subject: .thread(machine: item.computer["executorId"].text, row: item.row,
                           computer: item.computer["label"].text, title: item.title),
          groups: groups, navigate: navigate, moved: refresh,
          label: { NessieIcon(.more).frame(minWidth: 44, minHeight: 44) })
      }
    }
  }
}
