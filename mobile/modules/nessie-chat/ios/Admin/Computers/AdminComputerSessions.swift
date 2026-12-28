import NessieUI
import SwiftUI

/// The list chrome the reused session catalog needs: it is made of list sections.
private struct AdminComputerSessionList<Content: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String
  let refresh: @MainActor () -> Void
  @ViewBuilder let content: Content
  @State private var visible = false

  var body: some View {
    List { content }
      .refreshable { refresh() }
      .navigationTitle(title)
      .navigationBarTitleDisplayMode(.inline)
      .nessieTheme(palette.conversationTheme)
      .tint(palette.link)
      // The catalog's reads follow the screen only while it is the one in front.
      .environment(\.nativeClientsPageVisible, visible)
      .onAppear { visible = true }
      .onDisappear { visible = false }
  }
}

/// `/admin/computers/sessions`: every session the reader may open, and the way to bring older T3 history in.
struct AdminComputerSessionsPage: View {
  let session: AdminSession
  @State private var revision = 0
  @State private var choosing = false

  private var includesT3: Bool {
    let source = session.query["source"] ?? "all"
    return source == "all" || source == "t3"
  }

  var body: some View {
    AdminComputerSessionList(title: adminText("executors.sessions.title"), refresh: { revision += 1 }) {
      if includesT3 {
        Section {
          NessieListRow(adminText("executors.retainedImport.discover"), accessory: .chevron) {
            choosing = true
          }
          .listRowInsets(EdgeInsets())
        }
      }
      DevCatalog(
        api: session.api, machine: nil, revision: revision, navigate: { session.open($0) }, ownsDiscover: false)
    }
    .nessieSheet(adminText("executors.retainedImport.computer"), isPresented: $choosing, size: .large) {
      AdminComputerRetainedChooser(session: session) { id in
        choosing = false
        session.open(
          "/admin/computers/" + adminSegment(id) + "?tab=sessions&source=t3&retainedImport=1")
      }
    }
  }
}

/// The computers whose retained history could be imported.
private struct AdminComputerRetainedChooser: View {
  let session: AdminSession
  let choose: (String) -> Void
  @State private var paging = AdminComputerPaging()

  var body: some View {
    AdminComputerLoad(
      id: paging.key, failure: adminText("executors.retainedImport.unavailable"),
      load: { try await session.page(paging.path("/api/v1/executors?index=1")) }
    ) { envelope in
      let computers = envelope["data"].items
      if computers.isEmpty { NessieEmptyState(adminText("executors.retainedImport.noComputers")) }
      NessieSection {
        ForEach(computers, id: \.id) { computer in
          NessieListRow(computer["label"].text, accessory: .chevron) { choose(computer.id) }
        }
      }
      AdminPager(
        page: paging.page, pageCount: paging.pageCount(envelope["meta"]),
        total: envelope["meta"]["total"].count, pageSize: paging.limit,
        onPage: { paging.turn($0, meta: envelope["meta"]) })
    }
  }
}

/// The Sessions tab of one computer: who is using its apps, what is open on it and the session catalog.
struct AdminComputerSessionsTab<Header: View>: View {
  let session: AdminSession
  let data: AdminComputerData
  @ObservedObject var actions: AdminComputerActions
  let title: String
  @ViewBuilder let header: () -> Header
  let execution: () -> Void
  let retained: () -> Void

  private var windows: Bool { data.record["platformFacts"]["platform"]["os"].text == "windows" }

  var body: some View {
    let model = actions
    AdminComputerSessionList(title: title, refresh: { model.refresh() }) {
      Section {
        header()
          .buttonStyle(.borderless)
          .listRowInsets(EdgeInsets())
          .listRowBackground(Color.clear)
          .listRowSeparator(.hidden)
      }
      Section {
        if windows {
          NessieListRow(adminText("executors.executionIssuer.doorway"), accessory: .chevron, action: execution)
        }
        NessieListRow(adminText("executors.retainedImport.discover"), accessory: .chevron, action: retained)
        NessieListRow(
          adminText("settings.pairedAgents.t3Launch.title"),
          subtitle: adminText("settings.pairedAgents.t3Launch.doorway"), accessory: .chevron, subtitleLines: 6
        ) { session.open("/settings/security?tab=programs") }
      }
      if data.canManage {
        Section {
          AdminComputerInUse(session: session, computerID: data.id, actions: actions)
            .buttonStyle(.borderless)
            .listRowInsets(EdgeInsets())
          if codingSessionsUnchecked(data.access) {
            NessieListRow(adminText("computerPage.sessions.unchecked"), titleLines: 6)
          } else if data.access["executorId"].text == data.id {
            AdminComputerOpenSessions(session: session, computerID: data.id, name: data.name, actions: actions)
              .buttonStyle(.borderless)
              .listRowInsets(EdgeInsets())
          }
        }
      }
      DevCatalog(
        api: session.api, machine: data.id, revision: actions.revision, navigate: { session.open($0) },
        ownsDiscover: false)
    }
  }
}

/// Agents that hold this computer's apps for one conversation, each of which may be ended.
private struct AdminComputerInUse: View {
  let session: AdminSession
  let computerID: String
  @ObservedObject var actions: AdminComputerActions

  var body: some View {
    AdminComputerLoad(
      id: "leases:\(actions.revision)", every: .seconds(20),
      load: {
        let leases = try await session.get(adminComputerPath(computerID, "/leases")).items
        let users = (try? await session.get("/api/v1/identity/users"))?.items ?? []
        return (leases, users)
      }
    ) { data in
      NessieListRow(
        adminText("computerPage.inUse.title"), subtitle: adminText("computerPage.inUse.description"),
        subtitleLines: 8)
      if data.0.isEmpty { NessieListRow(adminText("computerPage.inUse.none"), titleLines: 4) }
      ForEach(data.0, id: \.id) { lease in row(lease, users: data.1) }
    }
  }

  @ViewBuilder private func row(_ lease: ChatValue, users: [ChatValue]) -> some View {
    let holder = lease["holderUserId"].text
    let person = users.first { $0.id == holder }?["displayName"].text ?? AdminComputerWords.unknownUser()
    let agent = lease["agent"]["name"].text
    let conversation = lease["conversation"]
    let until = AdminComputerWords.dateTime(lease["expiresAt"].text)
    NessieListRow(
      agent.isEmpty ? adminText("computerPage.inUse.agentHidden") : agent,
      subtitle: [
        adminText("computerPage.inUse.detail", ["person": person, "until": until]),
        conversation == .null
          ? adminText("computerPage.inUse.conversationHidden") : conversation["label"].text
      ].joined(separator: "\n"),
      subtitleLines: 6,
      action: conversation == .null
        ? nil : { session.open("/channels/" + adminSegment(conversation["channelId"].text)) })
    NessieButton(
      adminText("computerPage.inUse.endLabel", ["person": person]), variant: .plain, size: .compact,
      destructive: true, isLoading: actions.busy == lease.id
    ) {
      actions.run(lease.id, session, failure: adminText("computerPage.errors.endUse")) {
        try await session.post("/api/v1/executors/executor-leases/" + adminSegment(lease.id) + "/end")
      }
    }
    .nessiePageMargin()
  }
}

/// The coding sessions the computer says are open, with Close for the person who connected it.
private struct AdminComputerOpenSessions: View {
  let session: AdminSession
  let computerID: String
  let name: String
  @ObservedObject var actions: AdminComputerActions

  var body: some View {
    AdminComputerLoad(
      id: "coding:\(actions.revision)", every: .seconds(20),
      load: { try await session.get(adminComputerPath(computerID, "/coding-sessions")) }
    ) { reply in
      let open: Set<String> = ["starting", "working", "waiting_for_input"]
      let rows = reply["sessions"].items.filter { open.contains($0["status"].text) }
      if reply["checked"] != .null && !reply["checked"].yes {
        NessieListRow(adminText("computerPage.sessions.unchecked"), titleLines: 6)
      } else if !rows.isEmpty {
        NessieListRow(adminText("computerPage.sessions.running"))
        if !reply["canClose"].yes {
          NessieListRow(adminText("computerPage.sessions.ownerCloses", ["name": name]), titleLines: 6)
        }
        ForEach(rows, id: \.self) { row in card(row, canClose: reply["canClose"].yes) }
      }
    }
  }

  private func words(_ row: ChatValue) -> String {
    let work = row["ticketWork"]
    var lines = [AdminComputerWords.ago(row["updatedAt"].text)]
    if work != .null {
      let author = ["author": work["authorName"].text]
      lines.append(
        work["ticket"] == .null
          ? adminText("computerPage.sessions.ticketHidden", author)
          : adminText("computerPage.sessions.ticketAuthor", author))
    }
    if row["origin"].text == "external" { lines.append(adminText("computerPage.sessions.existing")) }
    return lines.joined(separator: " · ")
  }

  @ViewBuilder private func card(_ row: ChatValue, canClose: Bool) -> some View {
    let id = row["sessionId"].text
    let title = row["title"].text
    NessieListRow(
      title, subtitle: words(row),
      accessory: .pill(
        row["status"].text == "waiting_for_input"
          ? adminText("computerPage.sessions.status.waiting")
          : adminText("computerPage.sessions.status.working"),
        tone: row["status"].text == "waiting_for_input" ? .warning : .success),
      subtitleLines: 4
    ) { session.open("/admin/computers/" + adminSegment(computerID) + "/sessions/" + adminSegment(id)) }
    if canClose && canCloseCodingSession(row) {
      NessieButton(
        row["closing"].yes
          ? adminText("computerPage.sessions.closing")
          : adminText("computerPage.sessions.closeLabel", ["title": title]),
        variant: .plain, size: .compact, destructive: true, isLoading: actions.busy == id
      ) {
        guard !row["closing"].yes else { return }
        let body: [String: Any] = ["ownerKey": row["ownerKey"].text, "sessionId": id]
        actions.run(id, session, failure: adminText("computerPage.errors.close")) {
          try await session.post(adminComputerPath(computerID, "/coding-sessions/close"), body)
        }
      }
      .nessiePageMargin()
    }
  }
}

/// One session, drawn by the same readers Dev uses.
struct AdminComputerSessionPage: View {
  @EnvironmentObject private var palette: ChatPalette
  let session: AdminSession
  let executorID: String
  let sessionID: String
  @State private var visible = false

  var body: some View {
    reader
      .navigationBarTitleDisplayMode(.inline)
      .environment(\.nativeClientsPageVisible, visible)
      .onAppear { visible = true }
      .onDisappear { visible = false }
      .tint(palette.link)
  }

  @ViewBuilder private var reader: some View {
    let source = session.query["source"]
    if source == "local-t3" {
      DevT3SessionDetailPage(
        api: session.api, executorID: executorID, threadID: sessionID, navigate: { session.open($0) })
    } else {
      DevComputerSession(
        api: session.api, machine: executorID, session: sessionID, source: source,
        navigate: { session.open($0) })
    }
  }
}
