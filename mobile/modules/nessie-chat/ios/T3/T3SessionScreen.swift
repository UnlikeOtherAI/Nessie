import NessieUI
import SwiftUI

/// A coding session as T3 Code's own app shows it: its title and tools in the bar, the conversation with finished
/// work folded away, and the composer with T3's model picker.
struct T3SessionScreen: View {
  @Environment(\.scenePhase) private var phase
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var model: T3SessionModel
  @State private var drawer = ""
  @State private var choosesModel = false
  let navigate: (String) -> Void

  init(api: ChatAPI, executorID: String, threadID: String, navigate: @escaping (String) -> Void) {
    self.navigate = navigate
    _model = State(initialValue: T3SessionModel(api: api, executorID: executorID, threadID: threadID))
  }

  private var active: Bool { visible && phase == .active }

  var body: some View {
    T3SessionPage(
      model: model, openModels: { choosesModel = true }, openDrawer: { drawer = $0 },
      openThread: { navigate("/dev/t3/" + ClientsLink.segment(model.executorID) + "/" + ClientsLink.segment($0)) })
      .toolbar { T3SessionBar(model: model, navigate: navigate) { drawer = $0 } }
      .navigationTitle(model.title).navigationBarTitleDisplayMode(.inline)
      .nessieSheet(drawer.isEmpty ? "" : devWord("t3Session.drawers", drawer), isPresented: Binding(
        get: { !drawer.isEmpty && model.detail != .null }, set: { if !$0 { drawer = "" } }
      )) {
        DevT3Drawer(api: model.api, detail: model.detail, path: model.path, machine: model.executorID,
                    thread: model.threadID, kind: drawer, navigate: { route in drawer = ""; navigate(route) })
          .id(drawer).disabled(!model.currentRead)
      }
      .sheet(isPresented: $choosesModel) { T3ModelPicker(model: model).t3Surface() }
      .t3Surface()
      .task(id: active ? model.revision : -1) {
        guard active else { return }
        await model.follow()
      }
      .onDisappear { model.leave() }
  }
}

/// T3's header: a bold title with the project and computer under it, and the tools in one capsule.
private struct T3SessionBar: ToolbarContent {
  let model: T3SessionModel
  let navigate: (String) -> Void
  let open: (String) -> Void

  var body: some ToolbarContent {
    ToolbarItem(placement: .principal) {
      T3SessionTitle(model: model, navigate: navigate).t3Surface()
    }
    ToolbarItemGroup(placement: .topBarTrailing) {
      item("terminal", "terminal")
      item("branches", "point.topleft.down.to.point.bottomright.curvepath")
      item("workspace", "folder")
    }
  }

  private func item(_ kind: String, _ symbol: String) -> some View {
    Button { open(kind) } label: { Image(systemName: symbol) }
      .tint(.primary).disabled(!model.currentRead).accessibilityLabel(devWord("t3Session.drawers", kind))
  }
}

private struct T3SessionTitle: View {
  @Environment(\.t3Look) private var look
  let model: T3SessionModel
  let navigate: (String) -> Void

  var body: some View {
    Group {
      if model.session["canOrganize"].yes && model.currentRead {
        DevOrganizeMenu(
          api: model.api,
          subject: .thread(
            machine: model.executorID, row: model.session, computer: model.detail["machineLabel"].text,
            title: model.title),
          navigate: navigate, moved: { model.revision += 1 }, label: { words(menu: true) })
      } else { words(menu: false) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
  }

  private func words(menu: Bool) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 6) {
        Text(model.title).font(.system(size: 17, weight: .bold)).foregroundStyle(look[.foreground]).lineLimit(1)
        if menu {
          Image(systemName: "chevron.down.circle.fill").font(.system(size: 15))
            .symbolRenderingMode(.palette).foregroundStyle(look[.muted], look[.foreground].opacity(0.08))
        }
      }
      if !model.subtitle.isEmpty {
        Text(model.subtitle).font(.system(size: 13)).foregroundStyle(look[.muted]).lineLimit(1)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
    .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }
}

private struct T3SessionPage: View {
  @Environment(\.t3Look) private var look
  let model: T3SessionModel
  let openModels: () -> Void
  let openDrawer: (String) -> Void
  let openThread: (String) -> Void
  @State private var above = false
  @State private var jump = T3Jump()

  var body: some View {
    Group {
      if let drawing = model.drawing { conversation(drawing) } else { waiting }
    }
    .frame(maxWidth: .infinity, maxHeight: .infinity)
    .background(look[.screen].ignoresSafeArea())
    .safeAreaInset(edge: .bottom, spacing: 0) {
      if model.detail != .null { foot }
    }
  }

  @ViewBuilder private var waiting: some View {
    if model.failed || model.drawFailed {
      VStack(spacing: 12) {
        Text(devText("work.loadError")).t3Text(.label, .regular, .muted).multilineTextAlignment(.center)
        Button { model.drawFailed = false; model.revision += 1 } label: {
          Text(devText("monitor.retry")).t3Text(.label, .medium).padding(.horizontal, 20).frame(minHeight: 44)
            .background(look[.grouped], in: Capsule())
        }.buttonStyle(.nessieFade)
      }.padding(32)
    } else { ProgressView(devText("detail.loading")).tint(look[.muted]) }
  }

  private func conversation(_ drawing: T3Drawing) -> some View {
    T3History(
      cursor: model.drawnCursor, anchor: model.anchor,
      enabled: !model.busy && !model.failed && !model.detail["restored"].yes, retry: model.historyRetry,
      follows: !model.holds, jump: jump, aboveLatest: $above, earlier: model.earlier
    ) {
      if !model.drawnCursor.isEmpty {
        ProgressView().controlSize(.small).opacity(model.busy ? 1 : 0).frame(maxWidth: .infinity, minHeight: 32)
      }
      ForEach(drawing.rows) { row in
        T3RowView(row: row, labels: drawing.labels, model: model, openThread: openThread)
          .frame(maxWidth: 760, alignment: .leading).frame(maxWidth: .infinity)
          .padding(.horizontal, 16).devHistoryRow(row.id)
      }
      if drawing.rows.isEmpty {
        Text(model.emptyMessage).t3Text(.label, .regular, .muted).multilineTextAlignment(.center)
          .frame(maxWidth: .infinity).padding(32)
      }
      Color.clear.frame(height: 12)
    }
    .id(model.detail["environmentId"].text)
    .overlay(alignment: .bottom) {
      T3FloatingStatus(
        agents: drawing.agents, showsEnd: above, label: drawing.labels.end,
        toAgents: { jump.go(to: model.openAgents()) }, toEnd: { jump.go() }
      ).padding(.bottom, 4)
    }
  }

  private var foot: some View {
    VStack(spacing: 8) {
      if let trouble {
        Text(trouble).t3Text(.small, .medium, .danger).frame(maxWidth: .infinity, alignment: .leading)
          .padding(.horizontal, 14).padding(.vertical, 8)
          .background(look[.dangerSoft], in: .rect(cornerRadius: 14))
      }
      ForEach(model.requests, id: \.id) { item in
        T3RequestCard(item: item, busy: model.busy, respond: model.respond)
      }
      T3Composer(
        model: model, button: model.drawing?.button, labels: model.drawing?.labels, openModels: openModels,
        openDrawer: openDrawer)
    }
    .frame(maxWidth: 760).padding(.horizontal, 12).padding(.top, 6).padding(.bottom, 8)
    .frame(maxWidth: .infinity)
    .background {
      LinearGradient(
        colors: [look[.screen].opacity(0), look[.screen].opacity(0.6), look[.screen].opacity(0.9)],
        startPoint: .top, endPoint: .bottom).ignoresSafeArea()
    }
  }

  private var trouble: String? {
    if let key = model.errorKey { return devText(key) }
    guard model.drawing?.rows.isEmpty == false else { return nil }
    return model.failed || !model.detail["bridgeError"].text.isEmpty ? model.emptyMessage : nil
  }
}
