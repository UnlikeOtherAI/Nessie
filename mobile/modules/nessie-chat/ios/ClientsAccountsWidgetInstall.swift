import SwiftUI

/// Step 5: visibility, the embed code, the brief for an AI assistant, where it was last seen, and the key.
struct AccountsWidgetInstall: View {
  let context: AccountsWidgetContext
  let navigate: (String) -> Void
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var rotate = false
  @State private var remove = false

  private var widget: ChatValue { context.widget }
  private var snippet: String {
    "<script src=\"" + widget["scriptUrl"].text + "\" data-key=\"" + widget["key"].text + "\" async></script>"
  }
  private var origin: String {
    guard let url = URL(string: widget["scriptUrl"].text), let scheme = url.scheme, let host = url.host else {
      return widget["scriptUrl"].text
    }
    return scheme + "://" + host + (url.port.map { ":\($0)" } ?? "")
  }
  private var prompt: String {
    let domains = widget["limits"]["allowedDomains"].items.map(\.text)
    return accountsText("web.install.prompt", [
      "corner": accountsText("web.look.corners." + widget["appearance"]["position"].text),
      "domains": domains.isEmpty ? accountsText("web.install.promptNoDomains") : domains.joined(separator: ", "),
      "origin": origin, "snippet": snippet
    ])
  }

  var body: some View {
    let hidden = widget["limits"]["hiddenOnWebsites"].yes
    Section(accountsText("web.install.title")) {
      ClientsOptimisticToggle(title: accountsText("web.install.shown"), value: !hidden,
        refused: context.refused, change: { context.limits("hiddenOnWebsites", !$0) })
      AccountsHint(text: accountsText(hidden ? "web.install.shownOffHelp" : "web.install.shownHelp"))
      seen
      AccountsCopyRow(title: accountsText("web.install.snippetLabel"), value: snippet)
      ShareLink(item: snippet)
      AccountsHint(text: accountsText("web.install.snippetHelp"))
      AccountsHint(text: accountsText("web.install.ai"))
      AccountsWidgetCopy(title: accountsText("web.install.copyPrompt"),
        done: accountsText("web.install.promptCopied"), value: prompt)
      DisclosureGroup(accountsText("web.install.csp")) {
        AccountsHint(text: accountsText("web.install.cspHelp", ["origin": origin]))
      }
      DisclosureGroup(accountsText("web.install.advanced")) {
        AccountsCopyRow(title: accountsText("web.install.key"), value: widget["key"].text,
          copyTitle: accountsText("web.install.copyCode"))
        AccountsHint(text: accountsText("web.install.keyHelp"))
        rotateButton
      }
      if context.endpoint["canManage"].yes { removeButton }
      if let error = action.error { AccountsWarning(text: error) }
    }
  }

  @ViewBuilder private var seen: some View {
    let last = widget["seen"]
    let origin = last["lastOrigin"].text
    if last["lastSeenAt"] != .null && !origin.isEmpty {
      AccountsHint(text: accountsText("web.install.seen.live", [
        "domain": accountsWidgetHost(origin) ?? origin, "when": DevTime.relative(last["lastSeenAt"].text)
      ]))
    } else {
      AccountsHint(text: accountsText("web.install.seen.never"))
    }
  }

  private var rotateButton: some View {
    Button(accountsText("web.install.rotate"), role: .destructive) { rotate = true }
      .disabled(action.busy)
      .confirmationDialog(accountsText("web.install.rotateTitle"), isPresented: $rotate, titleVisibility: .visible) {
        Button(accountsText("web.install.rotateConfirm"), role: .destructive, action: newKey)
      } message: { Text(accountsText("web.install.rotateBody")) }
  }

  private var removeButton: some View {
    Button(accountsText("web.remove.action"), role: .destructive) { remove = true }
      .disabled(action.busy)
      .confirmationDialog(accountsText("web.remove.title", ["label": widget.label]), isPresented: $remove,
        titleVisibility: .visible) {
        Button(accountsText("web.remove.confirm"), role: .destructive, action: take)
      } message: { Text(accountsText("web.remove.body", ["label": widget.label])) }
  }

  private func newKey() {
    action.run(refusal: { accountsRefusal($0, [:], fallback: "web.install.rotateError") }, {
      try await context.api.get(context.path + "/key", "POST", [:])
      try Task.checkCancellation()
      reload()
    })
  }

  private func take() {
    action.run(refusal: { accountsRefusal($0, [:], fallback: "web.remove.error") }, {
      try await context.api.get(context.path, "DELETE", ["remove": true])
      try Task.checkCancellation()
      navigate(accountsHome)
    })
  }
}

/// A button that copies a longer brief without printing it on the page.
private struct AccountsWidgetCopy: View {
  let title: String
  let done: String
  let value: String
  @State private var copied = false

  var body: some View {
    Button {
      UIPasteboard.general.string = value
      copied = true
    } label: {
      Label(copied ? done : title, systemImage: "doc.on.doc")
    }
    .task(id: copied) {
      guard copied else { return }
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      copied = false
    }
  }
}
