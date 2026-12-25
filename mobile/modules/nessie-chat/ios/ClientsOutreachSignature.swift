import NessieUI
import Observation
import SwiftUI

/// The signature an email leaves with: what it says for the person sending, whether it is on for the
/// address, and which of the team's signatures it is.
@MainActor @Observable final class ReachSignatureState {
  struct Part: Identifiable {
    let id: String
    var words = AttributedString()
    var image: String?
  }
  private(set) var parts: [Part] = []
  private(set) var catalog = ChatValue.null
  private(set) var busy = false
  private(set) var error = ""
  private var overview = ChatValue.null
  private var settings = ChatValue.null
  private var values: [String: String] = [:]
  private var request = UUID()
  /// `mailbox:…` or `comms:…`, as the server names the account of an address. Empty when it has none.
  private var account = ""

  private var template: ChatValue {
    catalog["templates"].items.first { $0.id == catalog["signatureId"].text } ?? overview["template"]
  }
  var configured: Bool {
    !template["bodyMarkdown"].text.isEmpty || !template["design"]["smallPrint"].text.isEmpty ||
      template["design"]["logo"] != .null || template["design"]["banner"] != .null
  }
  /// A person may pick one of the team's signatures as their own.
  var choices: [ChatValue] { catalog["canChoose"].yes ? catalog["templates"].items : [] }
  var selectedId: String { catalog["signatureId"].text }
  var isEnabled: Bool { settings["enabled"].yes }
  var canToggle: Bool { configured && settings != .null && settings["canManage"].yes }
  var canTurnOn: Bool { configured && !isEnabled && settings["canManage"].yes }
  var canAdd: Bool { !configured && (catalog["canManageTeam"].yes || overview["canManage"].yes) }
  /// Whether there is anything to draw.
  var shows: Bool { !choices.isEmpty || !parts.isEmpty || canTurnOn || canAdd || !error.isEmpty }
  private var path: String { "/api/v1/identity/accounts/" + account + "/signature" }

  func load(_ api: ChatAPI, account: String, address: String) async {
    let read = UUID()
    request = read
    if account != self.account { parts = []; settings = .null }
    self.account = account
    do {
      async let info = api.get("/api/v1/comms/email-signature")
      async let library = api.get("/api/v1/comms/email-signature/catalog")
      let (summary, options) = try await (info, library)
      guard request == read, !Task.isCancelled else { return }
      (overview, catalog) = (summary, options)
      guard configured && !account.isEmpty else { settings = .null; parts = []; error = ""; return }
      async let state = api.get(path)
      async let fields = api.get("/api/v1/comms/email-signature/values/" + api.userID)
      async let person = api.get("/api/auth/me")
      let (opts, data, accountUser) = try await (state, fields, person)
      guard request == read, !Task.isCancelled else { return }
      values = data["values"].reachObject.mapValues(\.text)
      values["EMAIL"] = address
      values["FULL_NAME"] = accountUser["auth"]["providerType"].text == "uoa"
        ? "" : accountUser["user"]["displayName"].text
      settings = opts; error = ""
      parts = settings["enabled"].yes ? written() : []
    } catch {
      guard request == read, !Task.isCancelled else { return }
      settings = .null; parts = []; self.error = reachOutboxRefusal(error, reachText("b.problem.load"))
    }
  }

  func choose(_ id: String, api: ChatAPI, address: String) async {
    guard !busy && catalog["canChoose"].yes else { return }
    busy = true; defer { busy = false }
    do {
      let choice: Any = id.isEmpty ? NSNull() as Any : id
      try await api.get("/api/v1/comms/email-signature/choice", "PUT", ["signatureId": choice])
      await load(api, account: account, address: address)
    } catch { self.error = reachOutboxRefusal(error) }
  }

  func setEnabled(_ enabled: Bool, api: ChatAPI) async {
    guard !busy && canToggle && isEnabled != enabled else { return }
    busy = true; defer { busy = false }
    do {
      settings = try await api.get(path, "PUT", ["enabled": enabled]); error = ""
      parts = settings["enabled"].yes ? written() : []
    } catch { self.error = reachOutboxRefusal(error) }
  }

  func turnOn(_ api: ChatAPI) async {
    await setEnabled(true, api: api)
  }

  private func written() -> [Part] {
    ["divider", "logo", "body", "banner", "smallPrint"].compactMap { id in
      if id == "divider" { return template["design"][id].yes ? Part(id: id) : nil }
      if id == "body" || id == "smallPrint" {
        let text = render(id == "body" ? template["bodyMarkdown"].text : template["design"]["smallPrint"].text)
        guard !text.isEmpty else { return nil }
        let words = try? AttributedString(
          markdown: text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
        return Part(id: id, words: words ?? AttributedString(text))
      }
      return UUID(uuidString: template["design"][id]["attachmentId"].text).map {
        Part(id: id, image: $0.uuidString.lowercased())
      }
    }
  }

  /// A line whose fields are all empty is left out, as it is when the email is sent.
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
}

/// Inline signature controls and preview shown under an Outbox email.
struct ReachOutboxSignatureSection: View {
  let api: ChatAPI
  let signature: ReachSignatureState
  let address: String
  let editable: Bool
  let reload: () -> Void
  let navigate: (String) -> Void

  private var options: [NessieOption<String>] {
    [NessieOption("", reachText("s.library.default"))]
      + signature.choices.map { NessieOption($0.id, $0.label) }
  }

  private var hasContent: Bool {
    !signature.error.isEmpty || !signature.parts.isEmpty
      || (editable && (signature.canToggle || !signature.choices.isEmpty || signature.canAdd))
  }

  var body: some View {
    if hasContent {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
        if !signature.error.isEmpty {
          NessieErrorState(signature.error, layout: .inline, retry: reload)
            .nessiePageMargin()
        }
        if editable && signature.canToggle {
          NessieSwitchRow(
            reachText("s.compose.toggle"),
            detail: reachText(signature.isEnabled ? "s.compose.included" : "s.compose.excluded"),
            isOn: Binding(
              get: { signature.isEnabled },
              set: { next in Task { await signature.setEnabled(next, api: api) } }
            ),
            isBusy: signature.busy
          )
        }
        if editable && !signature.choices.isEmpty && (signature.isEnabled || !signature.canToggle) {
          NessieFormField(reachText("s.library.myChoice")) {
            NessieSelect(
              reachText("s.library.myChoice"),
              selection: Binding(
                get: { signature.selectedId },
                set: { next in Task { await signature.choose(next, api: api, address: address) } }
              ),
              options: options
            )
            .disabled(signature.busy)
          }
          .nessiePageMargin()
        }
        if editable && signature.canAdd {
          NessieLink(reachText("s.compose.addCompany")) {
            navigate("/admin/email-addresses?tab=signature")
          }
          .nessiePageMargin()
        }
        if signature.isEnabled && !signature.parts.isEmpty {
          ReachSignatureText(api: api, signature: signature)
            .nessiePageMargin()
        }
      }
    }
  }
}

/// The signature itself, in the type of the email above it.
struct ReachSignatureText: View {
  let api: ChatAPI
  let signature: ReachSignatureState
  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      ForEach(signature.parts) { part in
        if part.id == "divider" {
          NessieDivider()
        } else if let image = part.image {
          ReachSignatureImage(api: api, id: image)
        } else {
          Text(part.words)
            .nessieText(part.id == "body" ? .body : .footnote, part.id == "body" ? .ink : .inkMuted)
            .textSelection(.enabled)
        }
      }
    }
  }
}

/// The signature in a form, with the choices that go with it.
struct ReachSignature: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  @State private var signature = ReachSignatureState()
  private var account: String {
    let mailbox = endpoint["mailboxConnectionId"].text
    return mailbox.isEmpty ? "" : "mailbox:" + mailbox
  }
  var body: some View {
    Group {
      if !signature.shows { LoadStandIn() }
      if !signature.choices.isEmpty {
        Picker(reachText("s.library.myChoice"), selection: Binding(get: { signature.catalog["signatureId"].text },
          set: { new in Task { await signature.choose(new, api: api, address: endpoint["address"].text) } })) {
          Text(reachText("s.library.default")).tag("")
          ForEach(signature.choices, id: \.id) { Text($0.label).tag($0.id) }
        }
      }
      if !signature.parts.isEmpty {
        ReachSignatureText(api: api, signature: signature)
      } else if signature.canTurnOn {
        Text(reachText("s.compose.addressOff"))
        Button(reachText("s.compose.turnOn")) { Task { await signature.turnOn(api) } }
      } else if signature.canAdd {
        Button(reachText("s.compose.addCompany")) { navigate("/admin/email-addresses?tab=signature") }
      }
      if !signature.error.isEmpty { ReachFailure(message: signature.error) { Task { await load() } } }
    }.disabled(signature.busy).task(id: endpoint.id) { await load() }
  }
  private func load() async {
    await signature.load(api, account: account, address: endpoint["address"].text)
  }
}

private struct ReachSignatureImage: View {
  let api: ChatAPI
  let id: String
  @State private var image: UIImage?
  var body: some View {
    Group {
      if let image { Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 90) } else { LoadStandIn() }
    }.task(id: id) {
      image = nil
      if let data = try? await api.bytes("/api/attachments/" + id), !Task.isCancelled { image = UIImage(data: data) }
    }
  }
}
