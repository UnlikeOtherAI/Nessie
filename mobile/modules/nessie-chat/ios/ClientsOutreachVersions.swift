import SwiftUI

struct ReachVersions: View {
  let api: ChatAPI
  let path: String
  @State private var open = false
  @State private var rows: [ChatValue] = []
  @State private var before = 0
  @State private var selected = ChatValue.null
  @State private var busy = false
  @State private var error = ""
  var body: some View {
    DisclosureGroup(reachText("b.history.title"), isExpanded: $open) {
      ForEach(rows, id: \.self) { version in
        let number = version["version"].count
        Button {
          Task { await show(number) }
        } label: {
          VStack(alignment: .leading) {
            Text(reachText("b.history.version", ["version": "\(number)"]))
            Text([version["authorName"].text, reachDate(version["savedAt"].text)?.formatted() ?? ""]
              .filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption)
          }
        }
        if selected["version"].count == number {
          ForEach(["to", "cc", "subject", "body"], id: \.self) { key in
            if !selected[key].text.isEmpty {
              LabeledContent(reachText(["to": "b.brief.to", "cc": "b.brief.cc",
                "subject": "b.message.subject", "body": "b.message.body"][key]!), value: selected[key].text)
            }
          }
        }
      }
      if !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
      if busy { ProgressView() }
      if before > 0 { Button(reachText("b.history.older")) { Task { await load() } } }
    }.task(id: open) { if open && rows.isEmpty { await load() } }
  }
  @MainActor private func load() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let page = try await api.get(path + "/versions" + (before > 0 ? "?before=\(before)" : ""))
      rows += page["versions"].items
      before = page["nextBefore"].count; error = ""
    } catch { self.error = error.localizedDescription }
  }
  @MainActor private func show(_ number: Int) async {
    guard !busy else { return }
    if number == selected["version"].count { selected = .null; return }
    busy = true
    defer { busy = false }
    do { selected = try await api.get(path + "/versions/\(number)"); error = "" }
    catch { self.error = error.localizedDescription }
  }
}
