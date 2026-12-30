import NessieUI
import SwiftUI

/// A coding session as T3 Code's own app shows it: its title and tools in the bar, the conversation with finished
/// work folded away, and the composer with T3's model picker.
struct T3SessionScreen: View {
  @Environment(\.scenePhase) private var phase
  @Environment(\.nativeClientsPageVisible) private var visible
  @State private var model: T3SessionModel
  @State private var sheet: T3SheetKind?
  @State private var choosesModel = false
  @State private var width: CGFloat = 0
  @EnvironmentObject private var palette: ChatPalette
  let navigate: (String) -> Void

  init(api: ChatAPI, executorID: String, threadID: String, navigate: @escaping (String) -> Void) {
    self.navigate = navigate
    _model = State(initialValue: T3SessionModel(api: api, executorID: executorID, threadID: threadID))
  }

  private var active: Bool { visible && phase == .active }
  /// A tablet's bar runs over every column in the app's own colour.
  private var rail: Color? { T3Chrome.phone ? nil : palette.railInk }

  var body: some View {
    T3SessionPage(
      model: model, openModels: { choosesModel = true }, openDrawer: { sheet = T3SheetKind(id: $0) })
      .modifier(T3ThreadLinks(model: model, active: active))
      .environment(\.t3OpenThread, { model.followThread($0, navigate: navigate) })
      .environment(\.t3ShowAgents, { sheet = T3SheetKind(id: "agents") })
      .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
      .toolbar {
        T3SessionBar(model: model, room: width, rail: rail, navigate: navigate) { sheet = T3SheetKind(id: $0) }
      }
      .navigationTitle(model.title).navigationBarTitleDisplayMode(.inline)
      .sheet(item: $sheet) { sheet in
        T3SessionSheet(model: model, kind: sheet.id) { route in
          self.sheet = nil
          navigate(route)
        }.environment(\.t3OpenThread, { href in
          self.sheet = nil
          model.followThread(href, navigate: navigate)
        }).t3Surface()
      }
      // Access that ended takes what the sheet shows with it.
      .onChange(of: model.detail["environmentId"]) { _, _ in sheet = nil; choosesModel = false }
      .onChange(of: model.canSend) { if !$1 { choosesModel = false } }
      .sheet(isPresented: $choosesModel) { T3ModelPicker(model: model).t3Surface() }
      .t3Surface()
      .task(id: active ? model.revision : -1) {
        guard active else { return }
        await model.follow()
      }
      .onDisappear { model.leave() }
  }
}

/// One sheet at a time, including links reached from the conversation.
private struct T3SheetKind: Identifiable { let id: String }

/// T3's header: a bold title with the project and computer under it, and the tools in one capsule.
private struct T3SessionBar: ToolbarContent {
  let model: T3SessionModel
  /// The width of the screen the bar belongs to.
  let room: CGFloat
  /// The ink on the app's own bar; nil where T3's paper stands behind it.
  let rail: Color?
  let navigate: (String) -> Void
  let open: (String) -> Void

  var body: some ToolbarContent {
    // A menu in a bar takes ten points more at both ends. T3's title starts nearer to Back, and the end must give its
    // room up too: twelve points more on a phone, and the bar moves tools under "…".
    ToolbarItem(placement: .topBarLeading) {
      T3SessionTitle(model: model, rail: rail, width: max(80, room - (rail == nil ? 290 : 280)), navigate: navigate)
        .padding(.leading, snug ? -10 : 0).padding(.trailing, snug ? -6 : 0).t3Surface()
    }.reachPlainBarItem()
    ToolbarItemGroup(placement: .topBarTrailing) {
      item("terminal", "terminal")
      item("branches", "point.topleft.down.to.point.bottomright.curvepath")
      item("workspace", "folder")
    }
  }

  private var snug: Bool {
    if #available(iOS 26.0, *) { rail == nil } else { false }
  }

  private func item(_ kind: String, _ symbol: String) -> some View {
    Button { open(kind) } label: { Image(systemName: symbol) }
      .tint(rail ?? .primary).disabled(!model.currentRead)
      .accessibilityLabel(devWord("t3Session.drawers", kind))
  }
}

private struct T3SessionTitle: View {
  @Environment(\.t3Look) private var look
  let model: T3SessionModel
  let rail: Color?
  let width: CGFloat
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
      } else { words(menu: false).padding(.horizontal, 10) }
    }
  }

  private var ink: Color { rail ?? look[.foreground] }
  private var quiet: Color { rail?.opacity(0.7) ?? look[.muted] }

  private func words(menu: Bool) -> some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 6) {
        Text(model.title).font(.system(size: 17, weight: .bold)).foregroundStyle(ink).lineLimit(1)
        if menu {
          Image(systemName: "chevron.down.circle.fill").font(.system(size: 15))
            .symbolRenderingMode(.palette).foregroundStyle(quiet, ink.opacity(0.08))
        }
      }
      if !model.subtitle.isEmpty {
        Text(model.subtitle).font(.system(size: 13)).foregroundStyle(quiet).lineLimit(1)
      }
    }
    // A menu in a bar is as wide as its label, whatever is asked of it from outside.
    .frame(width: width, alignment: .leading).contentShape(Rectangle())
    .accessibilityElement(children: .combine).accessibilityAddTraits(.isHeader)
  }
}

private struct T3SessionPage: View {
  @Environment(\.t3Look) private var look
  let model: T3SessionModel
  let openModels: () -> Void
  let openDrawer: (String) -> Void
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
        Text(devText("native.bridge.failed")).t3Text(.label, .regular, .muted).multilineTextAlignment(.center)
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
    ) { viewport in
      if !model.drawnCursor.isEmpty {
        ProgressView().controlSize(.small).opacity(model.busy ? 1 : 0).frame(maxWidth: .infinity, minHeight: 32)
      }
      ForEach(drawing.rows) { row in
        T3HistoryRow(
          version: .init(row: row, labels: drawing.labels, width: viewport.width, scale: look.scale),
          viewport: viewport.height
        ) {
          T3RowView(row: row, labels: drawing.labels, model: model).equatable()
            .frame(maxWidth: 760, alignment: .leading).frame(maxWidth: .infinity).padding(.horizontal, 16)
        }
      }
      if drawing.rows.isEmpty {
        Text(model.emptyMessage).t3Text(.label, .regular, .muted).multilineTextAlignment(.center)
          .frame(maxWidth: .infinity).padding(32)
      }
      Color.clear.frame(height: 12)
    }
    .id(model.detail["environmentId"].text)
    // Whoever writes from further up goes to what they wrote, as in T3.
    .onChange(of: model.sent.count) { before, now in if now > before { jump.go() } }
    .overlay(alignment: .bottom) {
      T3FloatingStatus(
        agents: drawing.agents, showsEnd: above, labels: drawing.labels,
        toAgents: { openDrawer("agents") }, toEnd: { jump.go() }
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
