import SwiftUI

struct ClientsInboxTemplates: View {
  let api: ChatAPI
  let channel: String
  let policy: ChatValue
  let name: String
  let insert: (String, Set<String>) -> Void
  let navigate: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var templates: [ChatValue] = []
  @State private var loading = true
  @State private var error = ""
  var body: some View {
    NavigationStack {
      List {
        if loading { ProgressView() }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        if !loading && error.isEmpty && templates.allSatisfy({ variant($0) == nil }) {
          Text(inboxFormat("templates.composer.empty", ["channel": inboxText("providers." + channel)]))
          Button(inboxText("templates.composer.manage")) { dismiss(); navigate("/comms/outreach?tab=templates") }
        }
        ForEach(templates, id: \.id) { template in
          if let item = variant(template) {
            Button {
              let full = name.trimmingCharacters(in: .whitespacesAndNewlines)
              var body = item["body"].text
              if !full.isEmpty {
                for (key, value) in ["name": full, "first_name": full.split(whereSeparator: \.isWhitespace).first.map(String.init) ?? full] {
                  body = body.replacingOccurrences(of: "\\{\\{\\s*" + key + "\\s*\\}\\}", with: NSRegularExpression.escapedTemplate(for: value),
                    options: .regularExpression)
                }
              }
              insert(body, inboxTemplateFields(body))
              dismiss()
            } label: {
              VStack(alignment: .leading) { Text(template.label); Text(item["body"].text).lineLimit(3).font(.caption) }
            }
          }
        }
      }
      .navigationTitle(inboxText("templates.composer.insert"))
      .toolbar { Button(inboxText("close")) { dismiss() } }
      .task {
        do {
          let data = try await api.get(inboxPath("/api/v1/comms/outreach/templates", ["channel": channel]))
          templates = data["templates"].items.filter { $0["archivedAt"].text.isEmpty }.sorted { $0.label < $1.label }
        } catch { self.error = error.localizedDescription }
        loading = false
      }
    }
  }
  private func variant(_ template: ChatValue) -> ChatValue? {
    let rows = template["variants"].items.filter { $0["channel"].text == channel }.sorted {
      let left = $0["language"].text, right = $1["language"].text
      return left == right ? $0["revision"].count > $1["revision"].count : left < right
    }
    for wanted in [policy["preferredLanguage"].text.isEmpty ? policy["languages"].items.first?.text ?? "" :
      policy["preferredLanguage"].text, template["defaultLanguage"].text] where !wanted.isEmpty {
      if let exact = rows.first(where: { $0["language"].text.lowercased() == wanted.lowercased() }) { return exact }
      if let base = rows.first(where: { inboxLanguage($0["language"].text) == inboxLanguage(wanted) }) { return base }
    }
    return nil
  }
}

func inboxTemplateFields(_ text: String) -> Set<String> {
  let regex = try! NSRegularExpression(pattern: #"\{\{\s*([a-z][a-z0-9_]{0,39})\s*\}\}"#)
  return Set(regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).compactMap { match in
    Range(match.range(at: 1), in: text).map { String(text[$0]) }
  })
}
