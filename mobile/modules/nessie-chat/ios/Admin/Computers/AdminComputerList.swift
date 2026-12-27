import NessieUI
import SwiftUI

/// Where a list the server pages by cursor stands.
struct AdminComputerPaging: Equatable {
  var page = 1
  var limit = 25
  var cursor = ""
  var backward = false

  var key: String { "\(page):\(limit):\(cursor):\(backward)" }

  /// `base` already carries a query.
  func path(_ base: String) -> String {
    var path = base + "&limit=\(limit)&direction=" + (backward ? "backward" : "forward")
    if !cursor.isEmpty { path += "&cursor=" + adminQuery(cursor) }
    return path
  }

  mutating func turn(_ next: Int, meta: ChatValue) {
    backward = next < page
    cursor = next <= 1 ? "" : meta[backward ? "prevCursor" : "nextCursor"].text
    if next <= 1 { backward = false }
    page = max(1, next)
  }

  mutating func resize(_ size: Int) {
    self = AdminComputerPaging(limit: size)
  }

  func pageCount(_ meta: ChatValue) -> Int {
    if case .number(let total) = meta["total"] { return max(1, Int((total / Double(limit)).rounded(.up))) }
    return page + (meta["hasMore"].yes ? 1 : 0)
  }
}

private struct AdminComputerListData {
  let items: [ChatValue]
  let meta: ChatValue
  let own: Int?
  let running: [String: Int]
  let syncing: Set<String>
}

/// `/admin/computers` and a person's own computers: the list, adding one and the edits waiting for review.
struct AdminComputerList: View {
  let session: AdminSession
  let personal: Bool
  @StateObject private var actions = AdminComputerActions()
  @State private var paging = AdminComputerPaging()
  @State private var pairing: Bool
  @State private var drafts = false
  @State private var change: String?
  @State private var promotion: String?

  init(session: AdminSession, personal: Bool) {
    self.session = session
    self.personal = personal
    _pairing = State(initialValue: session.query["create"] != nil)
    _change = State(initialValue: session.query["accessChange"])
    _promotion = State(initialValue: session.query["promotion"])
  }

  private var title: String {
    session.route.pathname == "/admin/computers"
      ? adminText("computersHome.title") : adminText("computersHome.titlePersonal")
  }

  var body: some View {
    let model = actions
    AdminScreen(title: title, path: session.route.path, onRefresh: { await model.refresh() }) {
      NessieNotice(adminText("computersHome.description")).nessiePageMargin()
      AdminComputerButton(title: adminText("computersHome.addComputer")) { pairing = true }
      NessieSection {
        NessieListRow(
          adminText("executors.sessions.list"), subtitle: adminText("executors.sessions.subtitle"),
          accessory: .chevron
        ) { session.open("/admin/computers/sessions") }
      }
      AdminComputerDraftsRow(session: session, revision: actions.revision) { drafts = true }
      if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      AdminComputerLoad(
        id: "\(paging.key):\(actions.revision)", every: .seconds(20), retainOnFailure: false,
        load: { try await read(paging) }
      ) { data in
        list(data)
      }
    }
    .nessieSheet(
      adminText("computersHome.add.title"), isPresented: $pairing, size: .large
    ) {
      AdminComputerPairing(session: session, code: session.query["code"] ?? "") {
        pairing = false
        actions.refresh()
      }
    }
    .nessieSheet(adminText("executors.drafts.title"), isPresented: $drafts, size: .large) {
      AdminComputerDrafts(session: session, computerID: nil)
    }
    .nessieSheet(
      adminText("executors.review.promotionTitle"),
      isPresented: Binding(get: { promotion != nil }, set: { if !$0 { promotion = nil } }), size: .large
    ) {
      AdminComputerPromotionReview(
        session: session, promotionID: promotion ?? "",
        token: adminComputerFragment(session.route.path, "confirmationToken")
      ) {
        promotion = nil
        actions.refresh()
      }
    }
    .nessieSheet(
      adminText("executors.change.unknown.title"),
      isPresented: Binding(get: { change != nil }, set: { if !$0 { change = nil } }), size: .large
    ) {
      AdminComputerChangeReview(
        session: session, changeID: change ?? "",
        token: adminComputerFragment(session.route.path, "confirmationToken")
      ) { _ in
        change = nil
        actions.refresh()
      }
    }
  }

  @ViewBuilder private func list(_ data: AdminComputerListData) -> some View {
    if !data.items.isEmpty {
      NessieSection {
        ForEach(data.items, id: \.id) { record in
          let role = record["viewerAccess"]["kind"].text
          let revision = record["authorizationRevision"].count
          AdminComputerRow(
            session: session, record: record, running: data.running[record.id] ?? 0,
            syncing: data.syncing.contains(record.id), actions: actions
          )
          .id([session.viewer.teamID, session.viewer.userID, record.id, role, String(revision)])
        }
      }
      AdminPager(
        page: paging.page, pageCount: paging.pageCount(data.meta), total: data.meta["total"].count,
        pageSize: paging.limit, onPage: { paging.turn($0, meta: data.meta) },
        onPageSize: { paging.resize($0) }
      )
    }
    if data.items.isEmpty || data.own == 0 {
      if data.items.isEmpty {
        NessieEmptyState(adminText("computersHome.empty.body"))
      } else {
        AdminComputerNote(adminText("computersHome.othersSetUp"))
      }
      AdminComputerSetup(session: session)
    }
  }

  private func read(_ paging: AdminComputerPaging) async throws -> AdminComputerListData {
    let envelope = try await session.page(paging.path("/api/v1/executors?index=1"))
    let mine = try? await session.page("/api/v1/executors?index=1&ownership=mine&limit=1")
    let reported = try? await session.get("/api/v1/executors/executor-sessions?limit=100")
    let folders = try? await session.get("/api/v1/executors/folder-sync")
    let open: Set<String> = ["starting", "working", "waiting_for_input"]
    var running: [String: Int] = [:]
    for row in reported?.items ?? [] where open.contains(row["status"].text) {
      running[row["executorId"].text, default: 0] += 1
    }
    let syncing = (folders?["computers"].items ?? []).filter { $0["status"].text == "live" }
    return AdminComputerListData(
      items: envelope["data"].items, meta: envelope["meta"],
      own: mine.map { $0["meta"]["total"].count }, running: running,
      syncing: Set(syncing.map { $0["executorId"].text })
    )
  }
}

/// The value one `name=` in an address fragment carries. A confirmation token stays in memory only.
func adminComputerFragment(_ path: String, _ name: String) -> String {
  guard let hash = path.firstIndex(of: "#") else { return "" }
  for pair in path[path.index(after: hash)...].split(separator: "&") {
    let parts = pair.split(separator: "=", maxSplits: 1).map(String.init)
    if parts.count == 2, parts[0] == name { return parts[1].removingPercentEncoding ?? parts[1] }
  }
  return ""
}

/// The one row that says folder edits wait for the reader.
private struct AdminComputerDraftsRow: View {
  let session: AdminSession
  let revision: Int
  let open: () -> Void
  @State private var sentence = ""

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      LoadStandIn()
      if !sentence.isEmpty {
        NessieSection {
          NessieListRow(
            adminText("computersHome.drafts.review"), subtitle: sentence, leading: .dot(.warning),
            accessory: .chevron, subtitleLines: 6, action: open
          )
        }
      }
    }
    .task(id: revision) { await read() }
  }

  private func read() async {
    guard let drafts = try? await session.get("/api/v1/executors/executor-workspace-reviews/mine") else { return }
    let count = drafts.items.count
    guard count > 0 else {
      sentence = ""
      return
    }
    let computers = Set(drafts.items.map { $0["executorId"].text })
    var name = ""
    if computers.count == 1, let catalogue = try? await session.get("/api/v1/executors") {
      name = catalogue.items.first { computers.contains($0.id) }?["label"].text ?? ""
    }
    let values = ["count": "\(count)", "computer": name]
    sentence = name.isEmpty
      ? adminText("computersHome.drafts.noticeAnywhere_\(adminComputerForm(count))", values)
      : adminText("computersHome.drafts.notice_\(adminComputerForm(count))", values)
  }
}
