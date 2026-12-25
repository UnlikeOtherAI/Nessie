import NessieUI
import SwiftUI

/// A spreadsheet: read, and written by whoever may. The server calculates it; this shows what it says.
/// The same screen lives in docs/DocsSheetScreen.kt.
struct DocsSheetScreen: View {
  let api: ChatAPI
  let page: DocsPage
  let navigate: (String) -> Void
  let changed: () -> Void

  @StateObject private var session: DocsSheetSession
  @State private var writable = false
  @State private var mayTell = false
  @State private var tables = false
  @State private var request: DocsRequest?
  @State private var exporting = false
  @State private var naming = false
  @State private var panel: DocsSheetPanel?
  @State private var sortKeys: [DocsSheetSortKey] = []
  @State private var hasHeader = true
  @Environment(\.dismiss) private var dismiss
  @Environment(\.scenePhase) private var phase

  init(api: ChatAPI, page: DocsPage, navigate: @escaping (String) -> Void, changed: @escaping () -> Void) {
    self.api = api
    self.page = page
    self.navigate = navigate
    self.changed = changed
    _session = StateObject(wrappedValue: DocsSheetSession(pageID: page.id))
  }

  var body: some View {
    NessieScreen(width: .full, scrolls: false, spacing: NessieSpace.s0) {
      DocsSheetNotices(session: session, restore: restore)
      if session.find.isOpen { DocsSheetFindBar(session: session) }
      if let filter = session.filter, !filter.columns.isEmpty {
        DocsSheetFilterChips(session: session, filter: filter)
          .padding(.vertical, NessieSpace.s8)
      }
      DocsSheetSurface(session: session)
      DocsSheetFooter(session: session)
    }
    .nessieBottomBar {
      // The keyboard needs the room, and the line above the sheet has its own buttons.
      if session.layout != nil, !session.draft.isEditing {
        DocsSheetBar(session: session) { panel = $0 }
      }
    }
    .navigationTitle(page.title)
    .toolbar {
      NessieBarItems { NessieMoreButton(sections: actions) }
    }
    .modifier(DocsActions(api: api, request: $request) { gone in
      if gone { dismiss() } else { changed() }
    })
    .modifier(DocsSheetTools(
      api: api, page: page, tabs: session.layout?.tabs ?? [], active: session.sheet,
      exporting: $exporting, naming: $naming, changed: changed))
    .nessieSheet(title, isPresented: isOpen, size: size, confirm: confirm) { content }
    .task(id: page.id) { writable = (try? await DocsAPI.canEdit(api, page: page)) ?? false }
    .task { tables = await DocsAPI.tablesEnabled(api) }
    .task(id: page.spaceID) { mayTell = await DocsAPI.mayTellAgents(api, spaceID: page.spaceID) }
    .task(id: phase == .active) { if phase == .active { await session.run(api: api) } }
    .modifier(ClientsInboxLive(
      api: api, key: "docs-sheet:" + page.id, interval: 60, events: ["directory.updated"]
    ) { session.changed() })
    .onDisappear { session.commit(moving: false) }
  }

  // MARK: The menu

  private var actions: [[NessieMenuItem]] {
    let tell = { navigate(DocsAPI.tellAgentAddress(page)) }
    var sheet: [NessieMenuItem] = []
    if session.canWrite {
      sheet.append(NessieMenuItem(sheetsText("sort"), icon: .sort, disabled: session.isMoving) { panel = .sort })
      sheet.append(NessieMenuItem(sheetsText("find.findReplace"), icon: .search) {
        session.find.isOpen = true
        session.find.isReplacing = true
      })
    }
    if session.layout != nil {
      sheet.append(NessieMenuItem(docsText("sheet.export"), icon: .download) { exporting = true })
    }
    if session.canWrite {
      sheet.append(NessieMenuItem(docsText("sheet.saveVersion"), icon: .history) { naming = true })
    }
    if tables {
      sheet.append(NessieMenuItem(docsText("action.makeTable"), icon: .database) {
        navigate(DocsAPI.tableImportAddress(page))
      })
    }
    sheet.append(NessieMenuItem(sheetsText("details"), icon: .info) { panel = .details })
    return [sheet, page.rowActions(writable: writable, tell: mayTell ? tell : nil) { request = $0 }]
  }

  // MARK: What opens over the sheet

  private var isOpen: Binding<Bool> { Binding(get: { panel != nil }, set: { if !$0 { panel = nil } }) }
  private var title: String { panel.map { sheetsText("panel." + $0.rawValue) } ?? "" }
  private var size: NessieSheetSize { panel == .filter || panel == .details ? .large : .medium }

  private var confirm: NessieSheetAction? {
    guard panel == .sort else { return nil }
    return NessieSheetAction(
      sheetsText("sort.apply"), disabled: session.selection.isOneCell || sortKeys.isEmpty || session.isMoving
    ) {
      session.sort(session.selection, keys: sortKeys, hasHeader: hasHeader)
      panel = nil
    }
  }

  @ViewBuilder private var content: some View {
    switch panel {
    case .format: DocsSheetFormat(session: session)
    case .sort: DocsSheetSort(session: session, keys: $sortKeys, hasHeader: $hasHeader)
    case .filter: DocsSheetFilterForm(session: session) { panel = nil }
    case .sheets: DocsSheetTabs(session: session) { panel = nil }
    case .size: DocsSheetSizes(session: session)
    case .details:
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        DocsPresenceSection(peers: session.presence.peers)
        DocsExtras(api: api, page: page, writable: writable, open: follow, changed: restored)
      }
    case nil: EmptyView()
    }
  }

  private func follow(_ destination: DocsDestination) {
    if case .address(let address) = destination {
      panel = nil
      navigate(address)
    }
  }

  private func restored() {
    session.changed()
    changed()
  }

  private func restore(_ version: String) {
    session.savedVersion = nil
    session.work { api, _ in
      try await DocsAPI.restore(api, pageID: page.id, versionID: version)
      return .null
    } then: { _ in changed() }
  }
}

/// What a person has to know about the state of the sheet, above it.
private struct DocsSheetNotices: View {
  @ObservedObject var session: DocsSheetSession
  let restore: (String) -> Void

  var body: some View {
    VStack(spacing: NessieSpace.s8) {
      if let layout = session.layout, !layout.canWrite {
        NessieNotice(sheetsText("readOnly"), tone: .info)
      }
      if session.isOffline {
        NessieNotice(sheetsText(session.queue.isEmpty ? "offline" : "offlineWaiting"), tone: .warning)
      }
      if let refusal = session.refusal {
        NessieNotice(refusal, tone: .danger, onDismiss: { session.refusal = nil })
      }
      if let version = session.savedVersion {
        NessieNotice(sheetsText("savedVersion"), tone: .info, onDismiss: { session.savedVersion = nil }, actions: {
          NessieButton(sheetsText("restore"), size: .compact) { restore(version) }
            .disabled(session.isMoving)
        })
      }
    }
    .nessiePageMargin()
    .padding(.vertical, isEmpty ? NessieSpace.s0 : NessieSpace.s8)
  }

  private var isEmpty: Bool {
    let isQuiet = !session.isOffline && session.refusal == nil && session.savedVersion == nil
    return isQuiet && (session.layout == nil || session.canWrite)
  }
}

/// The line that holds a cell's content, and the grid under it.
private struct DocsSheetSurface: View {
  @ObservedObject var session: DocsSheetSession

  var body: some View {
    if let layout = session.layout {
      NessieFormulaLine(
        cell: session.draft.isEditing ? session.draft.cell.name : session.selection.name,
        text: Binding(
          get: { session.draft.isEditing ? session.draft.text : session.content(of: session.selection.first) },
          set: { text in
            guard session.draft.isEditing else { return }
            session.draft.text = text
            session.presence.moved()
          }),
        isEditing: Binding(
          get: { session.draft.isEditing },
          set: { if $0 { session.edit(session.selection.first) } else { session.commit(moving: false) } }),
        labels: DocsSheetWords.labels, canEdit: session.canWrite && !session.isMoving,
        onConfirm: { session.commit() }, onCancel: { session.cancel() })
      ZStack {
        grid(layout)
        if layout.sheet != session.sheet { NessieSpinner() }
      }
    } else if let failure = session.failure {
      NessieErrorState(failure) { session.refresh() }
      Spacer(minLength: 0)
    } else {
      NessieSpinner()
      Spacer(minLength: 0)
    }
  }

  private func grid(_ layout: DocsSheetLayout) -> some View {
    NessieSheetGrid(
      rows: NessieSheetAxis(
        count: session.rows, standard: CGFloat(layout.rowSize), runs: layout.rowSizes, frozen: layout.frozenRows),
      columns: NessieSheetAxis(
        count: session.columns, standard: CGFloat(layout.columnSize), runs: layout.columnSizes,
        frozen: layout.frozenColumns),
      labels: DocsSheetWords.labels, selection: session.draft.picked ?? session.selection, people: session.people,
      onSelect: { session.select($0) },
      onEdit: session.canWrite ? { session.edit($0) } : nil,
      onResize: session.canWrite && !session.isMoving
        ? { session.resize(.columns, $0, to: Double($1)) } : nil,
      // The grid says what it shows while it is being laid out, which is no time to change what it draws.
      onShow: { shown in Task { session.show(shown) } },
      value: { session.value(at: $0) })
      .frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}

/// The sheets, and the people who are in the workbook: a tap on a person goes to where they are.
private struct DocsSheetFooter: View {
  @ObservedObject var session: DocsSheetSession

  var body: some View {
    let tabs = (session.layout?.tabs ?? []).filter { !$0.hidden || $0.index == session.sheet }
    if !session.draft.isEditing {
      if tabs.count > 1 {
        NessieTabStrip(
          selection: Binding(get: { session.sheet }, set: { session.go(to: $0) }),
          tabs: tabs.map { NessieTab($0.index, $0.name) })
      }
      if session.presence.peers.contains(where: { $0.cells != nil }) {
        NessieChipStrip {
          ForEach(session.presence.peers) { peer in
            if let place = peer.cells {
              NessieChip(peer.name, icon: peer.isAgent ? .bot : .person, action: { follow(place) })
                .accessibilityHint(place.range.name)
            }
          }
        }
        .padding(.vertical, NessieSpace.s4)
      }
    }
  }

  private func follow(_ place: DocsPeerCells) {
    session.go(to: place.sheet)
    session.select(place.range)
  }
}

@MainActor enum DocsSheetWords {
  static var labels: NessieSheetLabels {
    NessieSheetLabels(
      empty: sheetsText("grid.empty"), row: sheetsText("grid.row"), column: sheetsText("grid.column"),
      all: sheetsText("grid.all"), formula: sheetsText("grid.formula"), content: sheetsText("grid.content"),
      confirm: sheetsText("grid.confirm"), cancel: sheetsText("cancel"), extendUp: sheetsText("grid.extendUp"),
      extendDown: sheetsText("grid.extendDown"), extendLeft: sheetsText("grid.extendLeft"),
      extendRight: sheetsText("grid.extendRight"))
  }
}
