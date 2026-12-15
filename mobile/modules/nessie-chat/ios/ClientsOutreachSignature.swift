import SwiftUI

struct ReachSignature: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  @State private var catalog = ChatValue.null
  @State private var overview = ChatValue.null
  @State private var settings = ChatValue.null
  @State private var values: [String: String] = [:]
  @State private var busy = false
  @State private var error = ""
  var template: ChatValue {
    catalog["templates"].items.first { $0.id == catalog["signatureId"].text } ?? overview["template"]
  }
  var configured: Bool {
    !template["bodyMarkdown"].text.isEmpty || !template["design"]["smallPrint"].text.isEmpty ||
      template["design"]["logo"] != .null || template["design"]["banner"] != .null
  }
  var account: String { "/api/v1/identity/accounts/mailbox:" + endpoint["mailboxConnectionId"].text + "/signature" }
  var body: some View {
    Group {
      if catalog["canChoose"].yes && !catalog["templates"].items.isEmpty {
        Picker(reachText("s.library.myChoice"), selection: Binding(get: { catalog["signatureId"].text },
          set: { new in Task { await choose(new) } })) {
          Text(reachText("s.library.default")).tag("")
          ForEach(catalog["templates"].items, id: \.id) { Text($0.label).tag($0.id) }
        }
      }
      if configured && settings["enabled"].yes {
        ForEach(["logo", "body", "banner", "smallPrint"], id: \.self) { part in
          if part == "body" || part == "smallPrint" {
            let text = render(part == "body" ? template["bodyMarkdown"].text : template["design"]["smallPrint"].text)
            if !text.isEmpty { Text((try? AttributedString(markdown: text,
              options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(text)) }
          } else if let imageID = UUID(uuidString: template["design"][part]["attachmentId"].text) {
            ReachSignatureImage(api: api, id: imageID.uuidString.lowercased())
          }
        }
      } else if configured && settings["canManage"].yes {
        Text(reachText("s.compose.addressOff"))
        Button(reachText("s.compose.turnOn")) { Task { await enable() } }
      } else if !configured && (catalog["canManageTeam"].yes || overview["canManage"].yes) {
        Button(reachText("s.compose.addCompany")) { navigate("/admin/email-addresses?tab=signature") }
      }
      if !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
    }.disabled(busy).task(id: endpoint.id) { await load() }
  }
  private func render(_ source: String) -> String {
    guard let regex = try? NSRegularExpression(pattern: #"\{([A-Z][A-Z0-9_]{0,63})\}"#) else { return source }
    return source.components(separatedBy: "\n").compactMap { line -> String? in
      let text = line as NSString
      let matches = regex.matches(in: line, range: NSRange(location: 0, length: text.length))
      if matches.isEmpty { return line }
      let result = NSMutableString(string: line)
      var visible = false
      for match in matches.reversed() {
        let value = values[text.substring(with: match.range(at: 1))] ?? ""
        visible = visible || !value.isEmpty
        result.replaceCharacters(in: match.range, with: value)
      }
      return visible ? String(result) : nil
    }.joined(separator: "\n")
  }
  @MainActor private func load() async {
    do {
      async let info = api.get("/api/v1/comms/email-signature")
      async let library = api.get("/api/v1/comms/email-signature/catalog")
      (overview, catalog) = try await (info, library)
      guard configured && !endpoint["mailboxConnectionId"].text.isEmpty else { settings = .null; return }
      async let options = api.get(account)
      async let fields = api.get("/api/v1/comms/email-signature/values/" + api.userID)
      async let person = api.get("/api/auth/me")
      let (opts, data, me) = try await (options, fields, person)
      try Task.checkCancellation()
      values = data["values"].reachObject.mapValues(\.text)
      values["EMAIL"] = endpoint["address"].text
      values["FULL_NAME"] = me["auth"]["providerType"].text == "uoa" ? "" : me["user"]["displayName"].text
      settings = opts; error = ""
    } catch { if !Task.isCancelled { settings = .null; self.error = error.localizedDescription } }
  }
  @MainActor private func choose(_ id: String) async {
    guard !busy && catalog["canChoose"].yes else { return }
    busy = true; defer { busy = false }
    do {
      let choice: Any = id.isEmpty ? NSNull() as Any : id
      try await api.get("/api/v1/comms/email-signature/choice", "PUT", ["signatureId": choice])
      await load()
    } catch { self.error = error.localizedDescription }
  }
  @MainActor private func enable() async {
    guard !busy && settings["canManage"].yes else { return }
    busy = true; defer { busy = false }
    do { settings = try await api.get(account, "PUT", ["enabled": true]); error = "" }
    catch { self.error = error.localizedDescription }
  }
}

private struct ReachSignatureImage: View {
  let api: ChatAPI
  let id: String
  @State private var image: UIImage?
  var body: some View {
    Group {
      if let image { Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 90) }
    }.task(id: id) {
      image = nil
      if let data = try? await api.bytes("/api/attachments/" + id), !Task.isCancelled { image = UIImage(data: data) }
    }
  }
}
