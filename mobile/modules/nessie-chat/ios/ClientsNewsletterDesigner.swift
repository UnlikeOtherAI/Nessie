import SwiftUI

struct NewsletterDesigner: View {
  @ObservedObject var store: NewsletterStore
  @Binding var document: ChatValue
  @Binding var subject: String
  @Binding var previewText: String
  @State private var input = ""
  @State private var messages: [[String:String]] = []
  @State private var refused: [String] = []
  @State private var error = ""
  @State private var stream: Task<Void,Never>?
  var body: some View {
    DisclosureGroup(newsletterText("builder.designer.name")) {
      ForEach(messages.indices, id: \.self) { index in
        let mine = messages[index]["role"] == "user"
        Text(messages[index]["content"] ?? "").frame(maxWidth: .infinity, alignment: mine ? .trailing : .leading)
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
      TextField(newsletterText("builder.designer.placeholder"), text: $input, axis: .vertical)
      if stream != nil {
        Button(newsletterText("actions.cancel")) { stream?.cancel() }
      } else {
        Button(newsletterText("builder.designer.ask")) { start() }
          .disabled(input.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || input.count > 20_000)
      }
    }.onDisappear { stream?.cancel() }
  }
  private func start() {
    guard stream == nil else { return }
    messages.append(["role":"user","content":input])
    input = ""
    error = ""
    let pictures = (store.records["pictures"]?.items ?? []).prefix(200).map {
      ["id":$0.id,"name":String($0.label.prefix(300))]
    }
    let body: [String:Any] = ["messages":Array(messages.suffix(200)), "document":document.newsletterJSON,
      "subject":subject, "previewText":previewText, "language":newsletterText("native.languageCode"),
      "notApplied":Array(refused.suffix(20)), "pictures":pictures]
    stream = Task { @MainActor in
      defer { stream = nil }
      do {
        let bytes = try await store.api.postEventStream(newsletterAPI + "/designer/chat", body)
        refused = []
        var event = ""
        for try await line in bytes.lines {
          try Task.checkCancellation()
          guard store.api.isActive else { throw CancellationError() }
          if line.hasPrefix("event:") { event = String(line.dropFirst(6)).trimmingCharacters(in: .whitespaces); continue }
          guard line.hasPrefix("data:"), let data = try? JSONDecoder().decode(ChatValue.self, from: Data(line.dropFirst(5).utf8)) else { continue }
          switch event {
          case "text.delta":
            if messages.last?["role"] != "assistant" { messages.append(["role":"assistant","content":""]) }
            messages[messages.count - 1]["content", default:""] += data["content"].text
          case "error":
            error = newsletterText(["BUDGET_EXCEEDED","CREDITS_EXHAUSTED"].contains(data["code"].text)
                                   ? "builder.designer.budgetExceeded" : "builder.designer.failed")
          case "tool_call.done":
            let state: [String:Any] = ["document":document.newsletterJSON,"subject":subject,"previewText":previewText]
            let applied = try ClientsOfflineRenderer.value("designerChange", [state,data["args"].newsletterJSON])
            if applied["ok"].yes {
              document = applied["state"]["document"]
              subject = applied["state"]["subject"].text
              previewText = applied["state"]["previewText"].text
            } else {
              let reason = String(applied["reason"].text.prefix(500))
              refused.append(reason)
              error = reason
            }
          default: break
          }
          event = ""
        }
      } catch { if !Task.isCancelled && store.api.isActive { self.error = newsletterRefusal(error, newsletterText("builder.designer.failed")) } }
    }
  }
}
