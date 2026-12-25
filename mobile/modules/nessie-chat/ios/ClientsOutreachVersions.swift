import NessieUI
import SwiftUI

/// The saved versions of a message, newest first. One opens in place to show what it said.
struct ReachVersions: View {
  let api: ChatAPI
  let path: String
  @State private var rows: [ChatValue] = []
  @State private var before = 0
  @State private var opened: Int?
  @State private var words: [Int: ChatValue] = [:]
  @State private var paging = NessiePagingState.loading
  @State private var busy = false
  @State private var error = ""
  private static let titles = [
    "to": "b.brief.to", "cc": "b.brief.cc", "subject": "b.message.subject", "body": "b.message.body"
  ]

  var body: some View {
    VStack(spacing: NessieSpace.s0) {
      ForEach(rows, id: \.self) { version in
        let number = version["version"].count
        NessieDisclosure(
          reachText("b.history.version", ["version": "\(number)"]),
          detail: [version["authorName"].text, reachDate(version["savedAt"].text)?.formatted() ?? ""]
            .filter { !$0.isEmpty }.joined(separator: " · "),
          isExpanded: Binding(get: { opened == number }, set: { opened = $0 ? number : nil })
        ) {
          if let saved = words[number] {
            ForEach(["to", "cc", "subject", "body"], id: \.self) { key in
              if !saved[key].text.isEmpty {
                NessieValueRow(reachText(Self.titles[key] ?? key), value: saved[key].text)
              }
            }
          } else {
            NessieSpinner()
          }
        }
      }
      if !error.isEmpty { NessieErrorState(error, layout: .inline) { Task { await show() } } }
      NessieLoadMore(paging, title: reachText("b.history.older")) { Task { await load() } }
    }
    .task { if rows.isEmpty { await load() } }
    .task(id: opened) { await show() }
  }

  @MainActor private func load() async {
    guard !busy else { return }
    busy = true; paging = .loading
    defer { busy = false }
    do {
      let page = try await api.get(path + "/versions" + (before > 0 ? "?before=\(before)" : ""))
      rows += page["versions"].items
      before = page["nextBefore"].count
      paging = before > 0 ? .more : .finished
    } catch { paging = .failed(reachOutboxRefusal(error, reachText("b.problem.load"))) }
  }

  @MainActor private func show() async {
    guard let number = opened, words[number] == nil else { return }
    do { words[number] = try await api.get(path + "/versions/\(number)"); error = "" }
    catch { if !Task.isCancelled { self.error = reachOutboxRefusal(error, reachText("b.problem.load")) } }
  }
}
