import NessieUI
import SwiftUI

/// An agent's own mail address: who it hears from, what it does with a message, and how it signs.
struct AdminAgentEmail: View {
  let session: AdminSession
  let agentID: String
  @StateObject private var actions = AdminAgentActions()

  private var base: String { "/api/v1/comms/agents/" + AdminAgentPath.part(agentID) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminAgentLoad(
        session: session, path: "/api/v1/comms/agent-email/config", failure: adminText("agents.email.loadFailed")
      ) { config in
        if config["data"]["available"].yes {
          subscription
          AdminAgentMailboxLoad(session: session, agentID: agentID, version: actions.version) { mailbox in
            AdminAgentMailSettings(session: session, base: base, mailbox: mailbox, agentID: agentID, actions: actions)
          }
        } else {
          AdminAgentNote(adminText("agents.email.unavailable"))
        }
      }
    }
  }

  private var subscription: some View {
    let path = base + "/email-subscription"
    return AdminAgentLoad(session: session, path: path, version: actions.version, quiet: true) { answer in
      let state = answer["data"]
      let on = state["subscribed"].yes
      if on || state["unavailable"].text.isEmpty {
        NessieSection {
          NessieSwitchRow(
            adminText("agents.email.subscription.label"), detail: adminText("agents.email.subscription.help"),
            isOn: Binding(get: { on }, set: { next in
              actions.run("subscribe", session, fallback: adminText("agents.email.subscription.failed")) {
                try await session.put(path, ["subscribed": next])
                actions.refresh()
              }
            }), isBusy: actions.busy == "subscribe")
        }
      } else {
        LoadStandIn()
      }
    }
  }
}

/// Reads an agent's mailbox. One the reader may not see answers like one that is not there.
struct AdminAgentMailboxLoad<Content: View>: View {
  let session: AdminSession
  let agentID: String
  var version = 0
  @ViewBuilder let content: (ChatValue) -> Content
  @State private var mailbox: ChatValue?
  @State private var missing = false
  @State private var problem: String?
  @State private var attempt = 0

  var body: some View {
    Group {
      if let mailbox {
        content(mailbox)
      } else if missing {
        AdminAgentNote(adminText("agents.email.noAccess"))
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSkeleton(.list, count: 3)
      }
    }
    .task(id: "\(agentID)|\(version)|\(attempt)") {
      problem = nil
      do {
        let next = try await session.get("/api/v1/comms/agents/" + AdminAgentPath.part(agentID) + "/mailbox")
        if Task.isCancelled { return }
        mailbox = next
      } catch {
        if Task.isCancelled { return }
        missing = (error as? ChatFailure)?.status == 404
        if missing { mailbox = nil }
        problem = session.errorMessage(error, fallback: adminText("agents.email.loadFailed"))
      }
    }
  }
}

private struct AdminAgentMailSettings: View {
  /// As much as the agent is told to do with its mail.
  private static let longestInstructions = 4000

  let session: AdminSession
  let base: String
  let mailbox: ChatValue
  let agentID: String
  @ObservedObject var actions: AdminAgentActions
  @State private var typed: String?
  @State private var signing = false

  private var manages: Bool { mailbox["canManage"].yes }
  private var saved: String { mailbox["incomingInstructions"].text }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminAgentProblem(actions: actions)
      if mailbox["status"].text == "suspended" {
        AdminAgentNote(adminText("agents.email.suspended"), tone: .warning)
      }
      NessieSection {
        let sender = mailbox["senderName"].text
        NessieListRow(
          mailbox["address"].text,
          subtitle: sender.isEmpty ? nil : adminText("agents.email.sendsAs", ["name": sender]), leading: .icon(.mail))
        NessieListRow(adminText("agents.email.openMailbox"), leading: .icon(.inbox), accessory: .chevron) {
          session.open("/admin/agents/" + AdminAgentPath.part(agentID) + "/mailbox")
        }
        toggle("enabled", adminText("agents.email.receive"), adminText("agents.email.receiveHelp"), locked: !manages)
        toggle(
          "canSend", adminText("agents.email.canSend"), adminText("agents.email.canSendHelp"),
          locked: !manages || !mailbox["enabled"].yes)
      }
      if manages { managing } else { AdminAgentNote(adminText("agents.email.readOnly")) }
    }
    .nessieSheet(adminText("emailSignatures.mailbox.title"), isPresented: $signing, size: .large) {
      AdminAgentSignature(session: session, mailbox: mailbox, actions: actions) { change in
        update("signature", ["signature": change])
      }
    }
  }

  private func toggle(_ key: String, _ title: String, _ detail: String, locked: Bool) -> some View {
    let help = key == "canSend" && manages
      ? adminText("agents.email.disabledHelp") : adminText("agents.email.readOnly")
    return NessieSwitchRow(
      title, detail: detail, isOn: Binding(get: { mailbox[key].yes }, set: { update(key, [key: $0]) }),
      isBusy: actions.busy == key, lockedReason: locked ? help : nil)
  }

  private func update(_ id: String, _ body: [String: Any], done: @escaping () -> Void = {}) {
    actions.run(id, session, fallback: adminText("agents.email.updateFailed")) {
      try await session.patch(base + "/mailbox", body)
      done()
      actions.refresh()
    }
  }

  @ViewBuilder private var managing: some View {
    let words = Binding(
      get: { typed ?? saved }, set: { typed = String($0.prefix(Self.longestInstructions)) })
    AdminAgentField(
      adminText("agents.email.instructions"), help: adminText("agents.email.instructionsHelp")
    ) { NessieTextArea(adminText("agents.email.instructionsPlaceholder"), text: words) }
    if words.wrappedValue != saved {
      AdminAgentButton(
        adminText("agents.email.saveInstructions"), variant: .primary, busy: actions.busy == "instructions"
      ) {
        let next = words.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)
        let sent = next.isEmpty ? NSNull() as Any : next as Any
        update("instructions", ["incomingInstructions": sent]) { typed = nil }
      }
    }
    AdminAgentLoad(session: session, path: base + "/mailbox/senders", version: actions.version) { answer in
      AdminAgentSenders(
        session: session, base: base, list: "allowed", title: adminText("agents.email.senders.allowed"),
        help: adminText("agents.email.senders.allowedHelp"), rules: answer["data"]["allowed"].items.map(\.text),
        actions: actions)
      AdminAgentSenders(
        session: session, base: base, list: "blocked", title: adminText("agents.email.senders.blocked"),
        help: adminText("agents.email.senders.blockedHelp"), rules: answer["data"]["blocked"].items.map(\.text),
        actions: actions)
    }
    NessieSection {
      NessieListRow(adminText("emailSignatures.mailbox.title"), leading: .icon(.pencil), accessory: .chevron) {
        signing = true
      }
    }
  }
}

/// The addresses an agent always hears from, or never does.
private struct AdminAgentSenders: View {
  let session: AdminSession
  let base: String
  let list: String
  let title: String
  let help: String
  let rules: [String]
  @ObservedObject var actions: AdminAgentActions
  @State private var typed = ""

  private var rule: String { typed.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieSection(title, footer: help) {
      ForEach(rules, id: \.self) { rule in
        HStack(spacing: NessieSpace.s0) {
          NessieListRow(rule)
          NessieMoreButton(items: [
            NessieMenuItem(
              adminText("agents.email.senders.removeRule", ["rule": rule]), icon: .trash, destructive: true
            ) { change(rule, remove: true) },
          ])
        }
      }
      HStack(spacing: NessieSpace.s8) {
        NessieTextField(adminText("agents.email.senders.placeholder"), text: $typed)
          .textInputAutocapitalization(.never)
          .keyboardType(.emailAddress)
          .autocorrectionDisabled()
          .accessibilityLabel(adminText("agents.email.senders.addLabel", ["list": title]))
        NessieButton(adminText("agents.email.senders.add"), isLoading: actions.busy == list) {
          change(rule, remove: false)
        }
        .disabled(rule.isEmpty || actions.busy != nil)
      }
      .padding(NessieSpace.s16)
    }
    AdminAgentProblem(actions: actions, only: list)
  }

  private func change(_ rule: String, remove: Bool) {
    actions.run(list, session, fallback: adminText("agents.email.updateFailed")) {
      let path = base + "/mailbox/senders"
      do {
        if remove {
          try await session.delete(path, ["list": list, "rule": rule])
        } else {
          try await session.post(path, ["list": list, "rule": rule])
          typed = ""
        }
      } catch let error as ChatFailure where error.code == "INVALID_SENDER" {
        throw ChatFailure(message: adminText("agents.email.senders.invalid"))
      }
      actions.refresh()
    }
  }
}
