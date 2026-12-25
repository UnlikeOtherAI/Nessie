import SwiftUI
import UIKit

/// Only an explicit null means the team has no provider. A failed or incomplete
/// settings read cannot enable edits or generate an unprotected embed.
func clientsFormsChallenge(_ api: ChatAPI) async throws -> ChatValue {
  let settings = try await api.get("/api/v1/comms/newsletter/settings")
  guard case .object(let object) = settings, let challenge = object["challenge"] else {
    throw ChatFailure(message: formsText("loadFailedOne"))
  }
  if challenge == .null { return .null }
  guard ["turnstile", "hcaptcha"].contains(challenge["provider"].text), !challenge["siteKey"].text.isEmpty else {
    throw ChatFailure(message: formsText("loadFailedOne"))
  }
  return .object(["provider": challenge["provider"], "siteKey": challenge["siteKey"]])
}

struct ClientsFormsPublication: View {
  let api: ChatAPI
  let form: ChatValue
  let previewOnly: Bool
  let navigate: (String) -> Void
  @State private var publication: ClientsRenderedForm?
  @State private var problem: String?
  @State private var copied = ""
  @State private var brief = false

  var body: some View {
    Section {
      if let problem {
        ClientsFormsProblem(message: problem) { Task { await load() } }
      } else if let publication {
        if previewOnly {
          ClientsFormsPreview(html: publication.preview, words: { formsText($0) })
            .accessibilityLabel(formsText("preview.frame"))
          Text(formsText("preview.note")).font(.footnote)
        } else {
          if form["blocked"] != .null {
            Text(formsText("blocked.noList"))
            Button(formsText("embed.blockedLink")) { navigate("/comms/contact-forms/" + form.id) }
          }
          if let url = URL(string: publication.pageURL), ["http", "https"].contains(url.scheme ?? "") {
            Link(formsText("openPage"), destination: url)
            Text(url.absoluteString).textSelection(.enabled)
            copyButton("copy", url.absoluteString)
          }
        }
      } else { ProgressView() }
    }.task(id: form["updatedAt"]) { await load() }

    if !previewOnly, let publication {
      Section {
        Text(formsText("embed.code.help"))
        Text(formsText(form["style"].text == "unstyled" ? "embed.code.unstyled" : "embed.code.styled"))
          .font(.footnote).foregroundStyle(.secondary)
        ScrollView([.horizontal, .vertical]) {
          Text(publication.embedCode).font(.caption.monospaced()).textSelection(.enabled)
        }.frame(height: 160)
        copyButton("embed.code.copy", publication.embedCode)
      } header: { Text(formsText("embed.code.title")) }
      Section {
        Button(formsText("embed.assistant.show")) { brief = true }
        copyButton("embed.assistant.copy", publication.assistantBrief)
      } header: { Text(formsText("embed.assistant.title")) }
      .sheet(isPresented: $brief) {
        NavigationStack {
          ScrollView { Text(publication.assistantBrief).textSelection(.enabled).padding() }
            .navigationTitle(formsText("embed.assistant.title"))
            .toolbar { Button(formsText("close")) { brief = false } }
        }
      }
      Section(formsText("embed.flow.title")) {
        Text(formsText("embed.flow.help")).font(.footnote).foregroundStyle(.secondary)
        Text(formsText("embed.flow.step1"))
        Text(form["notify"] == .null ? formsText("embed.flow.step2None")
          : formsString("embed.flow.step2", "mailbox", form["notify"]["address"].text))
        Text(formsText("embed.flow.step3"))
      }
    }
  }
  private func copyButton(_ key: String, _ value: String) -> some View {
    Button(copied == key ? formsText("embed.copied") : formsText(key)) {
      UIPasteboard.general.string = value
      copied = key
    }
  }
  private func load() async {
    publication = nil
    problem = nil
    copied = ""
    do {
      guard let adminOrigin = api.adminOrigin else { throw ChatFailure(message: formsText("loadFailedOne")) }
      var challenge: ChatValue = .null
      if form["challenge"].yes {
        challenge = try await clientsFormsChallenge(api)
      }
      let fields = form["fields"].items.compactMap { field -> ChatValue? in
        guard case .object(var values) = field else { return nil }
        values.removeValue(forKey: "propertyKey")
        return .object(values)
      }
      let publicForm = ChatValue.object([
        "accepting": .flag(form["blocked"] == .null), "brandName": form["title"],
        "buttonLabel": form["buttonLabel"], "challenge": challenge, "description": form["description"],
        "fields": .array(fields), "id": form["id"], "language": form["language"], "style": form["style"],
        "successMessage": form["successMessage"], "title": form["title"],
      ])
      let data = try await clientsRenderContactForm(publicForm, apiOrigin: api.endpoint, adminOrigin: adminOrigin)
      try Task.checkCancellation()
      publication = data
    } catch { if !Task.isCancelled { problem = formsRefusal(error, formsText("loadFailedOne")) } }
  }
}
