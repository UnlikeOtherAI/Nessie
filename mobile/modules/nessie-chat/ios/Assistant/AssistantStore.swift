import NessieUI
import SwiftUI
import UIKit

/// The one copy of the assistant's state on the native side, and the sheet that shows it. The conversation
/// and its draft belong to the signed-in session and to no screen, so they outlive the sheet and the page.
@MainActor
final class AssistantStore: ObservableObject {
  static let shared = AssistantStore()
  /// The server's limit for one message, and the web's.
  static let longest = 4_000

  @Published private(set) var state = AssistantState()
  @Published var draft = ""
  /// What the person looked at last. It decides where the sheet opens, as the web's rail does.
  @Published private(set) var view = AssistantView.help
  private var sheet: UIViewController?
  /// The app is putting the sheet away, so its end is not a person's wish.
  private var closing = false

  /// A session that can read billing, for the notice about credits.
  var api: ChatAPI? {
    let sessions = ChatSessions.shared.sessions
    if let api = state.front.flatMap({ sessions[$0] }), api.isActive { return api }
    return sessions.values.first { $0.isActive && !$0.userID.isEmpty }
  }

  var help: PageHelp? { state.front.flatMap { state.help[$0] } }

  /// The assistant's half of the sheet, unless this screen has only help.
  var hasChat: Bool { state.enabled }

  func receive(_ json: String) {
    let next: AssistantState
    do {
      next = try JSONDecoder().decode(AssistantState.self, from: Data(json.utf8))
    } catch {
      // The type of the failure only: the state holds what people wrote.
      PhoneStackHost.log.error("The assistant's state could not be read: \(String(describing: type(of: error)))")
      return
    }
    let last = state
    guard next != last else { return }
    if next.session != last.session {
      draft = ""
      view = .help
    } else if next.failure != nil, last.failure == nil, draft.isEmpty {
      // The question can be sent again as it was.
      draft = next.messages.last { $0.role == .user }?.content ?? ""
    }
    if let open = next.open { view = open }
    state = next
    if next.offered != last.offered || next.help.keys != last.help.keys {
      PhoneStackHost.current?.refreshBars()
    }
    present()
  }

  // MARK: - What a person does

  /// The button in a bar.
  func open(from owner: String) {
    // Beside a list the sheet speaks about the page that is open.
    guard let doorway = state.doorway(state.front) ?? state.doorway(owner) else { return }
    let chat = doorway.hasChat && (view == .chat || !doorway.hasHelp)
    show(chat ? .chat : .help, owner: owner)
  }

  func show(_ next: AssistantView, owner: String? = nil) {
    ask("open", ["view": next.rawValue], owner: owner)
  }

  func close() { ask("close") }

  func send() {
    let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard state.enabled, !state.busy, !text.isEmpty else { return }
    draft = ""
    ask("send", ["text": text])
  }

  func stop() { ask("stop") }
  func save() { ask("save") }
  func retry() { ask("retry") }

  /// Which help a screen has, where only the screen knows. Nil: its address decides.
  func name(help topic: String?, owner: String) {
    ask("helps", topic.map { ["topic": $0] } ?? [:], owner: owner)
  }

  private func ask(_ what: String, _ more: [String: String] = [:], owner: String? = nil) {
    guard !state.session.isEmpty else { return }
    let request = more.merging(["session": state.session, "do": what]) { _, own in own }
    guard let data = try? JSONEncoder().encode(request), let json = String(bytes: data, encoding: .utf8)
    else { return }
    PhoneStackHost.current?.send(owner ?? state.front ?? "stack", "assistant", json, nil)
  }

  // MARK: - The sheet

  /// Shows or closes the sheet as the state says. The core puts it away before a page opens, and asks for
  /// it again when the answer is done.
  private func present() {
    guard state.open != nil else {
      if let sheet, !closing {
        closing = true
        sheet.dismiss(animated: true)
      }
      return
    }
    guard sheet == nil, let host = PhoneStackHost.current else { return }
    var top: UIViewController = host.container
    while let presented = top.presentedViewController {
      if presented.isBeingDismissed {
        presented.transitionCoordinator?.animate(alongsideTransition: nil) { [weak self] _ in self?.present() }
        return
      }
      top = presented
    }
    guard top.viewIfLoaded?.window != nil else { return close() }
    let next = NativeChatSheetController(
      rootView: LocalizedChatRoot(palette: host.palette, content: AssistantSheet(store: self)))
    next.modalPresentationStyle = .pageSheet
    next.view.accessibilityIdentifier = "nessie.assistant"
    next.onDismiss = { [weak self] in
      guard let self else { return }
      let byPerson = !self.closing
      self.closing = false
      self.sheet = nil
      if byPerson, self.state.open != nil { self.close() } else { self.present() }
    }
    sheet = next
    top.present(next, animated: true)
  }
}
