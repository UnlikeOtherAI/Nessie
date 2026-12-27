import NessieUI
import SwiftUI

struct DevComputerSession: View {
  let api: ChatAPI
  let machine: String
  let session: String
  let source: String?
  let navigate: (String) -> Void
  @State private var revision = 0
  @State private var model = DevSessionModel()

  private var base: String {
    "/api/v1/executors/" + ClientsLink.segment(machine) + "/coding-sessions/" + ClientsLink.segment(session)
  }

  private func resolve() async throws -> ChatValue {
    let detail = try await api.get(ClientsLink.api(base + "/detail", ["sourceHint": source]))
    let identity = detail["identity"]
    guard detail["state"].text == "native", identity["executorId"].text == machine,
      identity["sessionId"].text == session, source == nil || source == identity["source"].text else {
      throw ChatFailure(message: devText("chat.error"), status: 403)
    }
    try Task.checkCancellation()
    return try await api.get(base + "/view?conversation=1")
  }

  var body: some View {
    ThemedList {
      DevRead(api: api, path: base + "/view?conversation=1&source=" + (source ?? ""),
              loadingKey: "detail.loading", errorKey: "chat.error", revision: revision,
              every: { _ in .seconds(5) }, request: resolve, content: { data in
        let chat = data["conversation"]
        let computer = data["executorLabel"].text
        NessieListRow(data["session"]["title"].text, subtitle: computer)
        DevSessionHeader(data: data)
        if !data["restored"].yes {
          DevSessionAccess(api: api, machine: machine, session: session, base: base, canShare: data["canShare"].yes,
                           revision: revision, navigate: navigate, refresh: { revision += 1 })
        }
        let requests = chat["requests"].items
        if chat["truncated"].yes { DevNote(text: devText("chat.recent", ["computer": computer])) }
        if data["transcriptVersion"].count == 2 {
          DevRead(api: api, path: base + "/transcript", loadingKey: "chat.transcript.loading",
                  errorKey: "chat.transcript.error", revision: revision,
                  every: { $0["more"].yes ? .milliseconds(100) : .seconds(5) },
                  cacheOnly: data["restored"].yes, content: { page in
            if page["oldest"].count >= 1 { DevNote(text: devText("chat.transcript.expired")) }
            let rows = DevTranscript.rows(page)
            if page["events"].items.isEmpty && requests.isEmpty { DevNote(text: devText("chat.empty")) }
            let inputs = page["events"].items.map { $0["entry"]["inputId"].text }.filter { !$0.isEmpty }
            ForEach(rows) { row in
              DevTranscriptEntry(
                kind: row.entry["kind"].text, role: row.entry["role"].text, name: row.entry["name"].text,
                text: row.entry["text"].text, when: row.when, turn: String(row.entry["turn"].count))
                .onChange(of: inputs, initial: true) { _, found in model.delivered.formUnion(found) }
            }
          })
        } else if chat != .null {
          ForEach(chat["messages"].items, id: \.id) { row in
            ForEach(Array(row["parts"].items.enumerated()), id: \.offset) { _, part in
              DevTranscriptEntry(
                kind: part["kind"].text, role: row["role"].text, name: part["name"].text,
                text: part["text"].text, when: row["at"].text)
            }
          }
          if chat["messages"].items.isEmpty && requests.isEmpty { DevNote(text: devText("chat.empty")) }
        } else if !data["screen"]["ansi"].text.isEmpty {
          DevTerminalView(ansi: data["screen"]["ansi"].text)
        }
        let context = DevSessionContext(
          api: api, base: base, computer: computer,
          program: DevSessionNotice.program(data["session"]["agent"].text),
          canInteract: data["canInteract"].yes && !data["restored"].yes, online: data["online"].yes,
          model: model, refresh: { revision += 1 })
        DevSessionRequests(context: context, requests: requests)
        DevSessionComposer(context: context, chat: chat)
      })
    }
    .navigationTitle(devText("chat.title"))
    .refreshable { revision += 1 }
    .task {
      model.refresh = { revision += 1 }
      model.open(DevSessionDraftStore(api: api, machine: machine, session: session))
    }
    .onDisappear { model.refresh = {} }
    .onChange(of: model.composer.settledID) { _, id in
      guard !id.isEmpty else { return }
      model.settled()
      revision += 1
    }
  }
}
