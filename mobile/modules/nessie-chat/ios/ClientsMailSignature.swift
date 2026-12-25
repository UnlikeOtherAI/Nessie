import SwiftUI

struct ClientsMailSignature: View {
  let api: ChatAPI
  let account: ChatValue
  @Binding var included: Bool?
  let navigate: (String) -> Void
  var allowsOverride = true
  @State private var catalog: ChatValue = .null
  @State private var overview: ChatValue = .null
  @State private var settings: ChatValue = .null
  @State private var identity: [String: String] = [:]
  @State private var error: String?
  @State private var busy = false
  @State private var reload = 0
  private var path: String {
    let provider = ["gmail", "microsoft"].contains(account["source"].text)
    let id = (provider ? "comms:" : "mailbox:") + account.id
    return "/api/v1/identity/accounts/" + ChatPath.encodedRouteSegment(id) + "/signature"
  }
  private var template: ChatValue {
    catalog["templates"].items.first { $0.id == catalog["signatureId"].text } ?? overview["template"]
  }
  private var configured: Bool {
    let design = template["design"]
    return !template["bodyMarkdown"].text.isEmpty || design["logo"] != .null ||
      design["banner"] != .null || !design["smallPrint"].text.isEmpty
  }
  var body: some View {
    Group {
      if catalog == .null && settings == .null && overview == .null && error == nil { LoadStandIn() }
      if catalog["canChoose"].yes && !catalog["templates"].items.isEmpty {
        Picker(mailText("sig.library.myChoice"), selection: Binding(get: { catalog["signatureId"].text }, set: { id in
          Task { await updateChoice(id) }
        })) {
          Text(mailText("sig.library.default")).tag("")
          ForEach(catalog["templates"].items, id: \.id) { Text($0["name"].text).tag($0.id) }
        }
      }
      if configured && settings != .null {
        if settings["enabled"].yes || (allowsOverride && included == true) {
          if allowsOverride {
            Toggle(mailText("signature"), isOn: Binding(get: { included ?? settings["enabled"].yes }, set: { included = $0 }))
          }
          if (allowsOverride ? included : nil) ?? settings["enabled"].yes { preview }
        } else if settings["canManage"].yes {
          Button(mailText("sig.compose.turnOn")) { Task { await enable() } }
        }
      } else if overview != .null && !configured && (catalog["canManageTeam"].yes || overview["canManage"].yes) {
        Button(mailText("sig.compose.addCompany")) { navigate("/admin/email-addresses?tab=signature") }
      }
      if let error {
        Text(error).foregroundStyle(.red)
        Button(mailText("mail.tryAgain")) { reload += 1 }
      }
    }
    .disabled(busy)
    .task(id: reload) {
      error = nil
      do {
        async let summary = api.get("/api/v1/comms/email-signature")
        async let choices = api.get("/api/v1/comms/email-signature/catalog")
        (overview, catalog) = try await (summary, choices)
        guard !Task.isCancelled, configured else { return }
        settings = try await api.get(path)
        async let fields = api.get("/api/v1/comms/email-signature/values/" + ChatPath.encodedRouteSegment(api.userID))
        async let person = api.get("/api/auth/me")
        let (details, me) = try await (fields, person)
        var values: [String: String] = [:]
        if case .object(let custom) = details["values"] { values = custom.mapValues(\.text) }
        values["EMAIL"] = account["address"].text
        values["FULL_NAME"] = me["auth"]["providerType"].text == "uoa" ? "" : me["user"]["displayName"].text
        identity = values
      } catch { if !Task.isCancelled { self.error = mailText("sig.panel.loadError") } }
    }
  }
  @ViewBuilder private var preview: some View {
    let design = template["design"]
    VStack(alignment: .leading, spacing: 4) {
      if design["divider"].yes { Divider() }
      graphic(design["logo"]["attachmentId"].text)
      let body = substitute(template["bodyMarkdown"].text)
      if !body.isEmpty { Text((try? AttributedString(markdown: body, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(body)) }
      graphic(design["banner"]["attachmentId"].text)
      if !design["smallPrint"].text.isEmpty { Text(substitute(design["smallPrint"].text)).font(.caption) }
    }
  }
  @ViewBuilder private func graphic(_ attachmentID: String) -> some View {
    if UUID(uuidString: attachmentID) != nil {
      let image = (catalog["images"].items + overview["images"].items).first { $0["attachmentId"].text == attachmentID }
      let imageID = image?["imageId"].text ?? ""
      ClientsMailSignatureImage(api: api, path: UUID(uuidString: imageID) != nil
        ? "/api/email-signature/images/" + imageID : "/api/attachments/" + attachmentID)
    }
  }
  private func substitute(_ markdown: String) -> String {
    guard let pattern = try? NSRegularExpression(pattern: #"\\?\{((?:\\?[A-Z0-9_])+)\\?\}"#) else { return markdown }
    return markdown.components(separatedBy: .newlines).compactMap { line -> String? in
      let source = line as NSString
      let matches = pattern.matches(in: line, range: NSRange(location: 0, length: source.length))
      let output = NSMutableString(string: line)
      var hasValue = false
      for match in matches.reversed() {
        let key = source.substring(with: match.range(at: 1)).replacingOccurrences(of: "\\", with: "")
        let value = identity[key] ?? ""
        hasValue = hasValue || !value.isEmpty
        output.replaceCharacters(in: match.range, with: value.replacingOccurrences(of: #"([\\\[\]\(\)*_])"#, with: #"\\$1"#, options: .regularExpression))
      }
      return matches.isEmpty || hasValue ? output as String : nil
    }.joined(separator: "\n")
  }
  @MainActor private func updateChoice(_ id: String) async {
    guard !busy else { return }
    busy = true; defer { busy = false }
    let value: Any = id.isEmpty ? NSNull() as Any : id
    do {
      _ = try await api.get("/api/v1/comms/email-signature/choice", "PUT", ["signatureId": value])
      reload += 1
    } catch { self.error = mailText("sig.library.choiceError") }
  }
  @MainActor private func enable() async {
    guard !busy else { return }
    busy = true; defer { busy = false }
    do {
      settings = try await api.get(path, "PUT", ["enabled": true])
      included = true
    } catch { self.error = mailText("sig.mailbox.saveError") }
  }
}

private struct ClientsMailSignatureImage: View {
  let api: ChatAPI
  let path: String
  @State private var image: UIImage?
  var body: some View {
    Group {
      if let image { Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 100) } else { LoadStandIn() }
    }
      .task(id: path) {
        image = nil
        if let bytes = try? await api.bytes(path), !Task.isCancelled, api.isActive {
          image = ChatAvatarImages.downsample(bytes, maxPixelSize: 600)
        }
      }
  }
}
