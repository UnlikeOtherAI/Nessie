import SwiftUI

/// Step 2: what a visitor is asked for before their first message goes.
struct AccountsWidgetIntake: View {
  let context: AccountsWidgetContext

  private func ask(_ field: String) -> some View {
    Picker(accountsText("web.intake." + field), selection: Binding(get: { context.widget["intake"][field].text },
      set: { context.intake(field, $0) })) {
      ForEach(["off", "optional", "required"], id: \.self) { Text(accountsText("web.intake.asks." + $0)).tag($0) }
    }
  }

  var body: some View {
    let intake = context.widget["intake"]
    let consent = intake["consent"]
    let identity = context.widget["crmIdentity"]
    Section(accountsText("web.intake.title")) {
      AccountsHint(text: accountsText("web.intake.lead"))
      ask("name")
      ask("email")
      if intake["email"].text != "off" {
        AccountsHint(text: identity == .null ? accountsText("web.intake.emailHelpNoIdentity")
          : accountsText("web.intake.emailHelpAs", ["name": identity["name"].text]))
      }
      ClientsOptimisticToggle(title: accountsText("web.intake.consent"), value: consent["required"].yes,
        refused: context.refused, change: { context.consent("required", $0) })
      AccountsHint(text: accountsText("web.intake.consentHelp"))
      if consent["required"].yes {
        AccountsSetting(title: accountsText("web.intake.consentText"), value: consent["text"].text, limit: 300,
          rule: accountsText("web.look.required"),
          valid: { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty },
          save: { context.consent("text", $0.trimmingCharacters(in: .whitespacesAndNewlines)) })
        AccountsSetting(title: accountsText("web.intake.consentUrl"), value: consent["url"].text,
          help: accountsText("web.intake.consentUrlHelp"), placeholder: "https://",
          rule: accountsText("web.intake.consentUrlInvalid"), keyboard: .URL, valid: Self.address,
          save: { value in
            let url = value.trimmingCharacters(in: .whitespacesAndNewlines)
            context.consent("url", url.isEmpty ? NSNull() as Any : url)
          })
      }
    }
  }

  private static func address(_ value: String) -> Bool {
    let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
    if text.isEmpty { return true }
    guard let url = URL(string: text), ["https", "http"].contains(url.scheme ?? "") else { return false }
    return url.host?.isEmpty == false
  }
}

/// Step 4: where the bubble may load and how much an agent may answer on its own.
struct AccountsWidgetLimits: View {
  let context: AccountsWidgetContext
  @State private var adding = ""
  @State private var problem: String?

  private var limits: ChatValue { context.widget["limits"] }
  private var domains: [String] { limits["allowedDomains"].items.map(\.text) }

  var body: some View {
    Section(accountsText("web.limits.title")) {
      refused
      Text(accountsText("web.limits.domains"))
      AccountsHint(text: accountsText("web.limits.domainsHelp"))
      if domains.isEmpty { AccountsWarning(text: accountsText("web.limits.domainsEmpty")) }
      ForEach(domains, id: \.self) { domain in
        HStack {
          Text(domain).font(.body.monospaced())
          Spacer()
          Button {
            context.limits("allowedDomains", domains.filter { $0 != domain })
          } label: {
            Image(systemName: "xmark.circle")
          }
          .buttonStyle(.borderless)
          .accessibilityLabel(accountsText("web.limits.removeDomain", ["domain": domain]))
        }
      }
      adder
      AccountsSetting(title: accountsText("web.limits.autoRepliesPerDay"),
        value: String(limits["autoRepliesPerDay"].count), help: accountsText("web.limits.autoRepliesHelp"),
        limit: 5, rule: accountsText("web.limits.autoRepliesRule"), keyboard: .numberPad,
        valid: { (1...10000).contains(Int($0) ?? 0) },
        save: { context.limits("autoRepliesPerDay", Int($0) ?? 200) })
      AccountsHint(text: accountsText("web.limits.autoRepliesUsed",
        ["used": String(context.widget["autoRepliesToday"].count)]))
      ClientsOptimisticToggle(title: accountsText("web.limits.pause"), value: limits["autoRepliesPaused"].yes,
        refused: context.refused, change: { context.limits("autoRepliesPaused", $0) })
      AccountsHint(text: accountsText("web.limits.pauseHelp"))
      DisclosureGroup(accountsText("web.limits.fixed")) { fixed }
    }
  }

  @ViewBuilder private var refused: some View {
    let attempt = context.widget["seen"]["refused"]
    if let host = accountsWidgetHost(attempt["origin"].text), !domains.contains(host) {
      AccountsWarning(text: accountsText("web.limits.refused",
        ["origin": host, "when": DevTime.relative(attempt["at"].text)]))
      Button(accountsText("web.limits.addRefused", ["domain": host])) {
        context.limits("allowedDomains", domains + [host])
      }
    }
  }

  @ViewBuilder private var adder: some View {
    TextField(accountsText("web.limits.domainPlaceholder"), text: $adding)
      .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
      .accessibilityLabel(accountsText("web.limits.domains"))
      .onSubmit(add)
      .onChange(of: adding) { _ in problem = nil }
    if let problem { AccountsWarning(text: problem) }
    Button(accountsText("web.limits.addDomain"), action: add)
      .disabled(adding.trimmingCharacters(in: .whitespaces).isEmpty)
  }

  private func add() {
    guard let domain = accountsWidgetDomain(adding) else {
      problem = accountsText("web.limits.domainInvalid")
      return
    }
    guard !domains.contains(domain) else {
      problem = accountsText("web.limits.domainDuplicate")
      return
    }
    context.limits("allowedDomains", domains + [domain])
    adding = ""
  }

  /// The bounds that are not settings, named so nobody hunts for a control. They are the server's constants.
  @ViewBuilder private var fixed: some View {
    let lines = [
      accountsText("web.limits.fixedList.messages", ["count": "10"]),
      accountsText("web.limits.fixedList.addressMessages", ["count": "30"]),
      accountsText("web.limits.fixedList.length", ["count": "2000"]),
      accountsText("web.limits.fixedList.conversations", ["count": "20"]),
      accountsText("web.limits.fixedList.open", ["count": "3"]),
      accountsText("web.limits.fixedList.perConversation", ["hour": "8", "day": "30"])
    ]
    ForEach(lines, id: \.self) { AccountsHint(text: "• " + $0) }
  }
}
