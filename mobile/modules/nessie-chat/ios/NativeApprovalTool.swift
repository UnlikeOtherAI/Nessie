import SwiftUI

/// An ordinary tool gate or publication, and every email send: what the agent wants to do, who finds out, the
/// exact arguments, and for a send the complete frozen email. Send is offered only once that email is on screen.
struct NativeToolApproval: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.locale) private var locale
  let env: NativeApprovalEnv
  let mail: NativeMailSource?
  var conversationPath: String?
  @State private var draft: NativeMailDraft?
  @State private var draftFailed = false
  @State private var savingGmailRule = false
  @State private var resolverName = ""

  private var gate: ChatValue { env.gate }
  private var context: ChatValue { env.context }
  private var canApprove: Bool {
    guard env.active, !env.busy, !savingGmailRule, !setup || !setupQuestion.isEmpty else { return false }
    guard let mail else { return true }
    return draft.map(mail.sendable) ?? false
  }

  private var advertising: String { context["advertisingOperation"].text }

  /// May an operator set a computer up: answered with Yes or No, and only when it names both.
  private var setup: Bool { gate["toolName"].text == "dev_thread_provision" }
  private var setupQuestion: String {
    let machine = context["setupMachine"].text
    let component = context["setupComponent"].text
    guard setup, !machine.isEmpty, !component.isEmpty else { return "" }
    return context["setupOperation"].text == "provision_machine"
      ? String(format: L("approval.setup.provision"), machine, component)
      : String(format: L("approval.setup.install"), component, machine)
  }

  /// An answered send's own line, once its "will receive" is no longer true.
  private var sendAnswer: String? {
    var status = env.approval["status"].text
    if status == "pending" && NativeApprovalModel.isExpired(env.approval) { status = "expired" }
    return NativeApprovalModel.answeredSendLine(tool: gate["toolName"].text, status: status)
  }

  /// Who approved or rejected an email, and when.
  private var decision: String? {
    guard mail != nil, let format = NativeApprovalModel.decisionFormat(env.approval) else { return nil }
    let when = NativeApprovalTime.relative(env.approval["resolvedAt"].text, locale: locale)
    return String(format: L(format), resolverName.isEmpty ? L("someone") : resolverName, when)
  }

  @MainActor private func readResolver() async {
    resolverName = ""
    let resolver = env.approval["resolverId"].text
    guard mail != nil, !resolver.isEmpty,
      let people = try? await env.api.get("/api/v1/identity/users") else { return }
    resolverName = NativeApprovalModel.personName(people, id: resolver)
  }

  /// Who finds out, or for an advertising operation what the press would authorise.
  private var audience: String {
    if setup { return L("approval.setup.audience") }
    if let sendAnswer { return L(sendAnswer) }
    guard !advertising.isEmpty else { return context["audience"].text }
    return context["advertisingSpend"].yes
      ? L("This can spend money on the selected ad account. Check the account, daily budget, currency and "
        + "time zone before approving.")
      : L("Review the client and exact changes below before approving.")
  }

  private var headline: String {
    if let label = NativeAdvertisingTerms.operations[advertising] { return L(label) }
    if let result = NativeApprovalModel.publicationMessage(env.approval) { return L(result) }
    if !setupQuestion.isEmpty { return setupQuestion }
    if !context["headline"].text.isEmpty { return context["headline"].text }
    if !env.approval["reason"].text.isEmpty { return env.approval["reason"].text }
    guard env.active else { return "" }
    switch gate["action"].text {
    case "knowledge.page.publish": return L("A page is waiting to be published.")
    case "agent.todo_template.publish": return L("A to-do template is waiting for approval.")
    default:
      let tool = gate["toolName"].text
      return String(format: L("The agent is waiting before it can run %@."), tool.isEmpty ? gate["action"].text : tool)
    }
  }

  /// The thing being decided, when it has a page of its own.
  private var subject: (label: String, path: String)? {
    let page = context["pageId"].text
    let space = context["spaceId"].text
    if gate["action"].text == "knowledge.page.publish", UUID(uuidString: page) != nil, UUID(uuidString: space) != nil {
      return (L("Open page"), "/knowledge-base?spaceId=" + space + "&pageId=" + page)
    }
    let agent = env.approval["agentId"].text
    if gate["action"].text == "agent.todo_template.publish", UUID(uuidString: agent) != nil {
      return (L("Open to-dos"), "/admin/agents/" + agent + "?tab=todos")
    }
    return nil
  }

  @MainActor private func readDraft() async {
    guard let mail, env.active else { return }
    draft = nil
    draftFailed = false
    do {
      let read = try await env.api.get(mail.path(approval: env.id))
      if let parsed = NativeMailDraft(read, approvalID: env.id) {
        draft = parsed
      } else {
        draftFailed = true
      }
    } catch {
      if !Task.isCancelled { draftFailed = true }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if !headline.isEmpty && headline != env.messageText { Text(headline).font(.headline) }
      if let decision { Text(decision).font(.caption).foregroundStyle(palette.textMuted) }
      if !audience.isEmpty { Text(audience).font(.subheadline.weight(.semibold)) }
      if !advertising.isEmpty { NativeAdvertisingTerms(env: env) }
      if !setup, !context["boundaryReason"].text.isEmpty {
        let reason = context["boundaryReason"].text
        let prompt = L("Your assistant wasn’t sure this fits your note, so it’s asking.")
        Text(mail != nil ? reason : prompt + " " + reason).font(.caption).foregroundStyle(palette.textMuted)
      }
      details
      mailDraft
      if let subject { NativeCardButton(title: subject.label) { env.navigate(subject.path) } }
      if let path = conversationPath.flatMap(NativeCardLinks.appPath) {
        NativeCardButton(title: L("Open conversation")) { env.navigate(path) }
      }
      if env.active {
        HStack {
          let yes = setup ? "Yes" : mail != nil ? "Send" : "Approve"
          NativeCardButton(title: L(yes), prominent: true, disabled: !canApprove) {
            env.decide("approved", nil, nil)
          }
          NativeCardButton(title: L(setup ? "No" : "Cancel"), disabled: env.busy || savingGmailRule) {
            env.decide("rejected", nil, nil)
          }
          if env.busy || savingGmailRule { ProgressView() }
        }
        if gate["toolName"].text == "gmail_draft_send", mail != nil, draft != nil {
          NativeGmailStopAsking(env: env, canApprove: canApprove, saving: $savingGmailRule)
        }
      }
    }
    .task(id: env.id + (env.active ? "#live" : "#closed")) { await readDraft() }
    .task(id: env.approval["resolverId"].text) { await readResolver() }
  }

  @ViewBuilder private var details: some View {
    let summary = context["inputSummary"].text
    if !summary.isEmpty, mail == nil {
      if context["contentPreview"].yes {
        Text(summary).font(.caption.monospaced()).textSelection(.enabled)
      } else {
        DisclosureGroup(L("Details")) {
          Text(summary).font(.caption.monospaced()).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }.font(.caption)
      }
    }
  }

  /// The complete frozen email, shown before anyone can send it.
  @ViewBuilder private var mailDraft: some View {
    if let mail, env.active {
      if let draft {
        NativeMailDraftView(api: env.api, draft: draft, showsHTML: mail.rendersHTML)
      } else if draftFailed {
        Text(L("The complete email can no longer be read. It cannot be approved."))
          .font(.caption).foregroundStyle(palette.danger)
      } else {
        HStack { ProgressView(); Text(L("Loading the full email to send…")).font(.caption) }
      }
    }
  }
}

/// A customer reply. The channel it goes out on decides how it is drawn: an email is its complete frozen draft,
/// anything else the ordinary card. A request the viewer's channels cannot classify is not answered here.
struct NativeClientsReplyApproval: View {
  @EnvironmentObject private var palette: ChatPalette
  let env: NativeApprovalEnv
  @State private var provider: String?
  @State private var failed = false

  private var conversationPath: String? {
    let id = env.context["commsConversationId"].text
    return provider == "email" && UUID(uuidString: id) != nil ? "/comms/conversations/" + id : nil
  }

  @MainActor private func classify() async {
    provider = nil
    failed = false
    let endpoint = env.context["commsEndpointId"].text
    guard UUID(uuidString: endpoint) != nil else {
      failed = true
      return
    }
    do {
      let read = try await env.api.get("/api/v1/comms/endpoints")
      let match = read["endpoints"].items.first { NativeApprovalModel.sameID($0["id"].text, endpoint) }
      if let kind = match?["provider"].text, !kind.isEmpty { provider = kind } else { failed = true }
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let provider {
        NativeToolApproval(env: env, mail: provider == "email" ? NativeMailSource(tool: "clients_reply") : nil,
          conversationPath: conversationPath)
      } else if failed {
        Text(L("Approval details are no longer available.")).font(.caption).foregroundStyle(palette.danger)
      } else {
        ProgressView()
      }
    }
    .task(id: env.id) { await classify() }
  }
}
