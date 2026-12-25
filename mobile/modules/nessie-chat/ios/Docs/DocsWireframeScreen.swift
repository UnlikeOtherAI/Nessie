import NessieUI
import SwiftUI

/// A wireframe: one of its pages drawn and ready to be tried, its other pages, and its style.
struct DocsWireframeScreen: View {
  let api: ChatAPI
  let page: DocsPage
  /// The page of it that the address opens.
  let file: String?
  let navigate: (String) -> Void
  let changed: () -> Void

  @StateObject private var player = DocsWireframePlayer()
  @StateObject private var presence = DocsPresence()
  @StateObject private var live = DocsLiveDraft()
  @State private var siblings: [DocsWireframeSibling] = []
  @State private var writable = false
  @State private var mayTell = false
  @State private var request: DocsRequest?
  @State private var listing = false
  @State private var styling = false
  @State private var detailed = false
  /// Whether the person is telling the designer what to change.
  @State private var asking = false
  @ObservedObject private var turn: DocsDesignTurn
  @State private var failure: String?
  @Environment(\.dismiss) private var dismiss

  init(
    api: ChatAPI, page: DocsPage, file: String?, navigate: @escaping (String) -> Void, changed: @escaping () -> Void
  ) {
    self.api = api
    self.page = page
    self.file = file
    self.navigate = navigate
    self.changed = changed
    turn = DocsDesignChats.turn(page: page.id)
  }

  private var written: String { page.latestVersion?.body ?? "" }
  private var routes: [String] { siblings.flatMap { $0.routes.keys.sorted() } }

  var body: some View {
    NessieScreen(width: .full, scrolls: false) {
      VStack(spacing: NessieSpace.s8) {
        header
        if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
        if waits {
          NessieEmptyState(
            docsText("design.working"), message: docsText("design.workingHint"), icon: .sparkles)
          Spacer(minLength: NessieSpace.s0)
        } else {
          content
        }
      }
      .padding(.top, NessieSpace.s8)
    }
    .navigationTitle(page.title)
    .toolbar {
      NessieBarItems { NessieMoreButton(items: menu) }
    }
    .modifier(DocsActions(api: api, request: $request) { gone in
      if gone { dismiss() } else { changed() }
    })
    .nessieSheet(docsText("wireframe.pages"), isPresented: $listing) { pages }
    .nessieSheet(docsText("action.details"), isPresented: $detailed, size: .large) { details }
    .modifier(DocsWireframeAsking(question: $player.question) { key, value in
      Task { follow(await player.answer(key, value)) }
    })
    .modifier(DocsDesignAsk(
      api: api, page: page, path: player.view?.path, turn: turn, isPresented: $asking, toast: $player.toast,
      navigate: navigate))
    .nessieToast($player.toast)
    .onChange(of: DocsWireframeReading(body: written, routes: routes, draft: live.files), initial: true) { _, next in
      player.read(next, file: file)
    }
    .onChange(of: page.revision, initial: true) { _, next in live.shown("package:" + String(next)) }
    .task(id: page.id) { await findSiblings() }
    // Not knowing is not permission: the style stays a reader's.
    .task(id: page.id) { writable = (try? await DocsAPI.canEdit(api, page: page)) ?? false }
    .task(id: page.spaceID) { mayTell = await DocsAPI.mayTellAgents(api, spaceID: page.spaceID) }
    // An agent edits wireframes while people look at them.
    .task(id: page.id) {
      live.listen(on: presence, api: api, pageID: page.id)
      await presence.run(api: api, pageID: page.id, surface: "wireframe", writerDone: changed)
      live.leave()
    }
  }

  /// The designer was asked for a new wireframe and has not begun: what is saved is an empty beginning.
  private var waits: Bool { live.files == nil && DocsDesignChats.awaits(page) }

  private var menu: [NessieMenuItem] {
    let items = [NessieMenuItem(docsText("action.details"), icon: .list) { detailed = true }]
    let tell = { navigate(DocsAPI.tellAgentAddress(page)) }
    return items + page.rowActions(writable: writable, tell: mayTell ? tell : nil) { request = $0 }
  }

  // MARK: Above the page

  @ViewBuilder private var header: some View {
    if let view = player.view, !waits {
      HStack(spacing: NessieSpace.s8) {
        if !player.trail.isEmpty {
          NessieIconButton(.back, label: docsText("wireframe.previous")) { Task { await player.back() } }
        }
        if !view.pages.isEmpty {
          NessieButton(view.name ?? docsText("wireframe.pages"), icon: .fileText, fullWidth: true) { listing = true }
            .accessibilityHint(docsText("wireframe.pages"))
        }
        // The designer changes the wireframe; this person says how, about the page they are looking at.
        if writable {
          NessieButton(
            docsText(turn.question == nil ? "wireframe.edit" : "design.changing"),
            icon: turn.question == nil ? .message : .sparkles, variant: .primary
          ) { asking = true }
        }
      }
      .nessiePageMargin()
    }
  }

  // MARK: Beside the page

  private var details: some View {
    DocsDesignDetails(
      api: api, page: page, peers: presence.peers, writable: writable,
      open: { destination in
        guard case .address(let address) = destination else { return }
        detailed = false
        navigate(address)
      },
      changed: {
        detailed = false
        changed()
      },
      about: { drawing })
  }

  /// How it is drawn, for everyone who opens it.
  @ViewBuilder private var drawing: some View {
    if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
    if writable, let view = player.view {
      NessieFormField(docsText("wireframe.style"), help: docsText("wireframe.sharedStyle")) {
        NessieSegmentedControl(
          docsText("wireframe.style"), selection: Binding(get: { view.mode }, set: { style($0) }),
          options: [
            NessieOption("card", docsText("wireframe.card")), NessieOption("line", docsText("wireframe.line"))
          ])
      }
      .nessiePageMargin()
    }
  }

  private var pages: some View {
    NessieSection {
      ForEach(player.view?.pages ?? [], id: \.path) { entry in
        NessieListRow(
          entry.name, leading: .icon(.fileText), accessory: entry.path == player.view?.path ? .check : .none
        ) {
          listing = false
          Task { await player.go(to: entry.path) }
        }
      }
    }
  }

  // MARK: The page

  @ViewBuilder private var content: some View {
    if written.isEmpty {
      NessieEmptyState(docsText("state.noContent"), icon: page.icon)
    } else if player.failed {
      NessieErrorState(docsText("wireframe.loadError"), retry: { Task { await player.retry() } })
    } else if let view = player.view {
      if let document = player.document {
        // One page is one drawing: the next starts at its own top, at its own size.
        NessieDrawnPage(
          document, pictures: DrawingPictures.written(document), label: view.name ?? page.title, style: .explorable,
          labels: NativeCardDiagram.labels
        ) { name in Task { follow(await player.act(name)) } }
        .id(view.path)
      } else if let source = view.source {
        ScrollView { DocsBlocksView(blocks: [.code(language: "yaml", text: source)]).nessiePageMargin() }
      } else {
        NessieNotice(docsText("wireframe.invalid"), tone: .warning).nessiePageMargin()
        Spacer(minLength: NessieSpace.s0)
      }
    } else {
      NessieSkeleton(.detail)
    }
  }

  /// Opens the page of another package that owns a route. Its list may be older than the package, so it is asked again.
  private func follow(_ route: String?) {
    guard let route else { return }
    Task {
      for known in siblings where known.routes[route] != nil {
        guard let now = try? await DocsWireframeAPI.sibling(api, id: known.pageID, beside: page),
          let file = now.routes[route], !file.isEmpty else { continue }
        navigate(DocsWireframeAPI.address(known.pageID, file: file))
        return
      }
    }
  }

  @MainActor private func findSiblings() async {
    do {
      siblings = try await DocsWireframeAPI.siblings(api, of: page)
    } catch {
      // The wireframe works without them: only links to the packages beside it are plain words.
      NSLog("Docs: the wireframes beside this one were not read: %@", error.localizedDescription)
    }
  }

  private func style(_ mode: String) {
    guard writable, !styling, mode != player.view?.mode else { return }
    styling = true
    failure = nil
    Task {
      defer { styling = false }
      do {
        try await DocsWireframeAPI.style(api, page: page, mode: mode)
      } catch {
        guard api.isActive else { return }
        failure = docsText("wireframe.actionError")
      }
      changed()
    }
  }
}

/// Asks for the value of a field that was tapped in a drawing.
private struct DocsWireframeAsking: ViewModifier {
  @Binding var question: DocsWireframeQuestion?
  let answer: (String, String) -> Void

  @State private var text = ""

  private var title: String {
    let label = question?.label ?? ""
    return label.isEmpty ? docsText("wireframe.field") : label
  }

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        title, isPresented: Binding(get: { question != nil }, set: { if !$0 { question = nil } }), confirm: confirm
      ) { field }
      .onChange(of: question?.key, initial: true) { _, _ in text = question?.value ?? "" }
  }

  private var confirm: NessieSheetAction? {
    guard let question, question.kind != "choice" else { return nil }
    return NessieSheetAction(docsText("action.done")) { answer(question.key, text) }
  }

  @ViewBuilder private var field: some View {
    if let question {
      switch question.kind {
      case "choice":
        NessieSection {
          ForEach(question.options ?? [], id: \.self) { option in
            NessieListRow(option.title, accessory: option.value == question.value ? .check : .none) {
              answer(question.key, option.value)
            }
          }
        }
      case "long":
        NessieFormField(title) { NessieTextArea("", text: $text) }.nessiePageMargin()
      default:
        NessieFormField(title) { NessieTextField("", text: $text) }.nessiePageMargin()
      }
    }
  }
}
