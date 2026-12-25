import NessieUI
import SwiftUI

/// What a wireframe is drawn from: its package, the routes of the packages beside it, and the files somebody is writing
/// into it right now.
struct DocsWireframeReading: Equatable {
  var body = ""
  var routes: [String] = []
  var draft: [DocsDraftFile]?
}

/// A wireframe while somebody tries it: the page on screen, the pages before it, and what its elements ask.
@MainActor final class DocsWireframePlayer: ObservableObject {
  @Published private(set) var view: DocsWireframeView?
  @Published private(set) var document: NessieDrawnDocument?
  /// The pages walked through, so that a person can go back the way they came.
  @Published private(set) var trail: [String] = []
  @Published var question: DocsWireframeQuestion?
  @Published var toast: NessieToast?
  @Published private(set) var failed = false

  private let screen = UUID().uuidString
  private var reading = DocsWireframeReading()
  private let newest = DocsNewest<DocsWireframeReading>()
  /// Counts what was asked, so that a late answer never covers a newer one.
  private var turn = 0

  /// Reads the package again when it or the packages beside it changed. The page on screen stays, unless somebody
  /// begins to write another.
  func read(_ next: DocsWireframeReading, file: String?) {
    newest.ask(next) { [weak self] next in
      guard let self, self.reading != next || self.view == nil else { return }
      self.reading = next
      await self.open(self.view?.path ?? file)
    }
  }

  func retry() async { await open(view?.path) }

  func go(to path: String) async {
    guard path != view?.path else { return }
    if let now = view?.path { trail.append(now) }
    await open(path)
  }

  func back() async {
    guard let last = trail.popLast() else { return }
    await open(last)
  }

  private func open(_ path: String?) async {
    var request: [String: Any] = [
      "screen": screen, "action": "openWireframe", "body": reading.body, "siblings": reading.routes,
      "close": docsText("wireframe.close")
    ]
    if let path { request["path"] = path }
    if let draft = reading.draft { request["draft"] = draft.map { ["path": $0.path, "text": $0.text] } }
    turn += 1
    let mine = turn
    do {
      let next = try await DrawingReader.ask(request, for: DocsWireframeView.self)
      guard mine == turn, !Task.isCancelled else { return }
      // Too little of the change stands to draw it: what is on screen stays.
      if next == nil, reading.draft != nil, view != nil { return }
      view = next
      document = next?.document
      failed = next == nil
    } catch {
      guard mine == turn, !Task.isCancelled else { return }
      failed = true
    }
  }

  /// Returns the route of another package that the tap leads to.
  func act(_ name: String) async -> String? {
    await take(["screen": screen, "action": "act", "name": name])
  }

  func answer(_ key: String, _ value: String) async -> String? {
    question = nil
    return await take(["screen": screen, "action": "answer", "name": key, "value": value])
  }

  private func take(_ request: [String: Any]) async -> String? {
    turn += 1
    let mine = turn
    let found: DocsWireframeTurn?
    do {
      found = try await DrawingReader.ask(request, for: DocsWireframeTurn.self)
    } catch {
      if mine == turn { toast = NessieToast(docsText("wireframe.actionError")) }
      return nil
    }
    guard let found, mine == turn else { return nil }
    document = found.document
    // A message that closes by itself must not take an open question with it.
    if let ask = found.ask { question = ask }
    if !found.notices.isEmpty {
      toast = NessieToast(found.notices.map(\.words).joined(separator: "\n"))
    }
    if let later = found.later { wait(later) }
    if let page = found.page { await go(to: page) }
    return found.sibling
  }

  /// A message of the wireframe that leaves by itself.
  private func wait(_ milliseconds: Double) {
    let path = view?.path
    Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(milliseconds + 20))
      guard let self, self.view?.path == path else { return }
      _ = await self.act("tick")
    }
  }

  deinit {
    let screen = screen
    Task { @MainActor in DrawingReader.leave(screen) }
  }
}
