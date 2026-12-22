import NessieUI
import SwiftUI

/// One prepared message, opened as the letter it is. What is typed saves itself; Send stands in the bar
/// and every other answer is under More.
struct ReachReader: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let id: String
  let parameters: [String: String]
  let navigate: (String) -> Void
  @Bindable var edit: ReachOutboxEdit
  @StateObject private var editor = NessieRichTextState()
  @State private var signature = ReachSignatureState()
  @State private var attachments = ReachAttachments()
  @State private var admittedGrant: ClientsGrant?
  @State private var doorwayGrant: ClientsGrant?
  @State private var senders: [ChatValue] = []
  @State private var media = ChatValue.null
  @State private var mediaError = ""
  @State private var mediaAttempt = 0
  @State private var others = 0
  @State private var note = ""
  @State private var every = false
  @State private var address: ReachAddress?
  @State private var panel = ReachReaderPanel.schedule
  @State private var showsPanel = false
  @State private var choosesSender = false
  @State private var error = ""
  @State private var saveError = ""
  @State private var busy = false
  @State private var latestRead = UUID()
  @State private var seenVersion = 0

  private var grant: ClientsGrant { ClientsGrant(api) }
  private var queue: ReachOutboxQueueStore { ReachOutboxSession.scoped(api).queue }
  private var admitted: Bool { admittedGrant == grant && api.isActive }
  private var doorway: ClientsReadKey { ClientsReadKey(grant: grant, query: reachCriteria(parameters)) }
  private var item: ChatValue { edit.item }
  private var path: String { "/api/v1/comms/outbox/items/" + id }
  private var status: String { item["status"].text }
  private var email: Bool { item["channel"].text == "email" }
  private var words: String { edit.draft["body"]?.text ?? "" }
  private var editable: Bool { status == "to_review" && item["canChange"].yes && edit.conflict == nil }
  /// Send and Schedule are this person's to press, once the message is complete.
  private var answering: Bool {
    (editable || status == "scheduled") && item["canChange"].yes && edit.conflict == nil
      && item["staleFollowupConversationId"] == .null
  }
  private var from: String { edit.draft["senderEndpointId"]?.text ?? item["endpointId"].text }
  private var sender: ChatValue? { senders.first { $0.id == from } }
  private var senderAllowed: Bool { email && item["agent"] != .null ? sender != nil : item["canSend"].yes }
  /// The message goes from an address this person does not answer on, but it may go from one of theirs.
  private var canChooseSender: Bool {
    editable && email && item["requestId"] != .null && !senderAllowed && !senders.isEmpty
  }
  private var complete: Bool {
    !blank(words) && (!email || !blank(edit.draft["subject"]?.text ?? "")) && media["refusals"].items.isEmpty
      && !attachments.busy
  }
  private var canSend: Bool { answering && complete && !busy && (senderAllowed || canChooseSender) }
  /// A half-written address waits until the person leaves the line, and the server keeps no email without
  /// a subject or any text.
  private var savable: Bool {
    admitted && editable && !busy && edit.dirty && address == nil && !blank(words)
      && (!email || !blank(edit.draft["subject"]?.text ?? ""))
  }

  private func blank(_ words: String) -> Bool { words.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }

  var body: some View {
    letter
      .task(id: grant) { await follow() }
      .task(id: doorway) {
        let changedGrant = doorwayGrant != nil && doorwayGrant != grant
        doorwayGrant = grant
        await ReachOutboxSession.scoped(api).resolveDoorway(api, criteria: doorway.query, revalidate: changedGrant)
      }
      .task(id: ReachSaveKey(draft: edit.draft, ready: savable)) {
        guard savable else { return }
        do { try await Task.sleep(for: .milliseconds(700)) } catch { return }
        await save()
      }
      .task(id: ClientsReadKey(grant: grant, query: ["body": words, "email": "\(admitted && email)",
        "attempt": "\(mediaAttempt)", "status": status])) { await checkMedia() }
      .task(id: ClientsReadKey(grant: grant, query: ["sender": sender?.id ?? "", "status": status])) {
        await loadSignature()
      }
      .onDisappear {
        if admitted && edit.dirty && !busy { Task { await save() } }
      }
  }

  private var letter: some View {
    NessieScreen(spacing: NessieSpace.s0, onRefresh: { await reload() }) {
      notices
      if admitted && item != .null {
        ReachLetter(
          api: api, item: item, draft: $edit.draft, address: $address, editable: editable, senders: senders,
          media: media, editor: editor, signature: signature, attachments: attachments,
          reloadSignature: { Task { await loadSignature() } })
      } else if error.isEmpty {
        NessieSkeleton(.detail)
      }
    }
    .disabled(busy)
    .safeAreaInset(edge: .top, spacing: NessieSpace.s0) { if busy { NessieSpinner() } }
    .safeAreaInset(edge: .bottom, spacing: NessieSpace.s0) {
      if editor.isFocused && editable && email {
        NessieRichTextBar(editor, labels: .reach, attachments: attachments.menu)
      }
    }
    .overlay(alignment: .topTrailing) { senderChoice }
    .nessieTopBar(title, overflow: overflow, primary: primary)
    .nessieSheet(panel.title, isPresented: $showsPanel, confirm: panelAction) { panelContent }
    .nessieAppearance(palette)
  }

  /// Stands right under Send, which it answers.
  private var senderChoice: some View {
    Color.clear
      .frame(width: NessieSize.controlRegular, height: NessieSize.borderWidth)
      .nessieActions(
        reachText("b.notice.chooseSender", ["from": item["from"].text]), isPresented: $choosesSender,
        items: senders.map { row in
          NessieMenuItem(id: row.id, row["address"].text) { edit.draft["senderEndpointId"] = .string(row.id) }
        }, cancelTitle: reachText("r.actions.cancel"))
  }

  private var notices: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if let problem = [error, saveError].first(where: { !$0.isEmpty }) {
        NessieNotice(problem, tone: .danger) {
          NessieLink(reachText("r.actions.retry")) { Task { await retry() } }
        }
      }
      if !attachments.problem.isEmpty && !attachments.adding {
        NessieNotice(attachments.problem, tone: .danger, onDismiss: { attachments.problem = "" })
      }
      if admitted && item != .null {
        if !mediaError.isEmpty {
          NessieNotice(mediaError, tone: .warning) {
            NessieLink(reachText("r.actions.retry")) { mediaAttempt += 1 }
          }
        }
        ReachReaderNotices(
          item: item, conflict: edit.conflict, cannotSend: answering && !senderAllowed && !canChooseSender,
          mediaRefused: !media["refusals"].items.isEmpty, perform: perform,
          reapply: { edit.reapply(); error = "" }, discard: { edit.conflict = nil; error = "" },
          navigate: navigate)
      }
    }
    .nessiePageMargin()
  }

  // MARK: - The bar

  private var title: String {
    let name = item["recipient"].label
    return !admitted || name.isEmpty ? reachText("b.reader.title") : name
  }

  private var primary: NessieBarAction? {
    guard admitted, item["canChange"].yes, ["to_review", "scheduled"].contains(status) else { return nil }
    let label = switch (status, item["channel"].text) {
    case ("scheduled", _): "b.actions.sendNow"
    case (_, "email"): "b.actions.sendEmail"
    case (_, "sms"): "b.actions.sendSms"
    default: "b.actions.sendNow"
    }
    return NessieBarAction(.paperPlane, label: reachText(label), disabled: !canSend) { withSender { perform("send") } }
  }

  private var overflow: [[NessieMenuItem]] {
    guard admitted else { return [] }
    return [editable ? answers : [], email && editable ? emailOptions : [], reading, editable ? [refusal] : []]
      .filter { !$0.isEmpty }
  }

  private var answers: [NessieMenuItem] {
    var items = [
      NessieMenuItem(reachText("b.actions.schedule"), icon: .calendarClock, disabled: !canSend) {
        withSender { show(.schedule) }
      }
    ]
    if item["agent"] != .null {
      items.append(NessieMenuItem(reachText("b.actions.sendBack"), icon: .reply) { show(.sendBack) })
    }
    return items
  }

  private var emailOptions: [NessieMenuItem] {
    var items = [tracking]
    if !signature.choices.isEmpty {
      items.append(NessieMenuItem(reachText("s.library.myChoice"), icon: .pencilLine) { show(.signature) })
    }
    if signature.canTurnOn {
      items.append(NessieMenuItem(reachText("s.compose.turnOn"), icon: .pencilLine) {
        Task { await signature.turnOn(api) }
      })
    } else if signature.canAdd {
      items.append(NessieMenuItem(reachText("s.compose.addCompany"), icon: .pencilLine) {
        navigate("/admin/email-addresses?tab=signature")
      })
    }
    return items
  }

  private var tracking: NessieMenuItem {
    let label = reachText("b.tracking.label")
    if item["trackingDisabledBy"].text == "team" {
      return NessieMenuItem(label + ": " + reachText("b.tracking.teamOff"), icon: .eyeOff) {
        navigate("/comms/email-tracking")
      }
    }
    let on = item["trackingAllowed"] != .flag(false) && edit.draft["trackOpens"] != .flag(false)
    return NessieMenuItem(label, icon: .eye, disabled: item["trackingAllowed"] == .flag(false), selected: on) {
      edit.draft["trackOpens"] = .flag(!on)
    }
  }

  private var reading: [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    if editable && edit.editedByPerson {
      items.append(NessieMenuItem(reachText("b.message.restore"), icon: .undo) {
        edit.draft.merge(item["agentMessage"].reachObject) { $1 }
      })
    }
    if item["contentVersion"].count > 1 || ["scheduled", "sending", "sent"].contains(status) {
      items.append(NessieMenuItem(reachText("b.history.title"), icon: .history) { show(.history) })
    }
    if !item["reason"].text.isEmpty || !item["findings"].items.isEmpty || !item["evidence"].items.isEmpty {
      items.append(NessieMenuItem(reachText("b.brief.title"), icon: .circleHelp) { show(.reasons) })
    }
    return items
  }

  private var refusal: NessieMenuItem {
    NessieMenuItem(reachText("b.actions.skip"), icon: .minusCircle) { perform("skip") }
  }

  /// Sending needs an address this person answers on. One is offered before anything goes out.
  private func withSender(_ run: () -> Void) {
    if canChooseSender { choosesSender = true } else { run() }
  }

  // MARK: - Panels

  private func show(_ next: ReachReaderPanel) { panel = next; error = ""; showsPanel = true }

  private var panelAction: NessieSheetAction? {
    switch panel {
    case .schedule:
      NessieSheetAction(
        reachText("b.schedule.confirm"),
        disabled: !canSend || edit.date <= Date() || edit.date > ReachSchedulePanel.latest, isLoading: busy
      ) { perform("schedule") }
    case .sendBack:
      NessieSheetAction(reachText("b.sendBack.submit"), disabled: blank(note) || busy, isLoading: busy) {
        perform("send-back")
      }
    case .history, .reasons, .signature: nil
    }
  }

  @ViewBuilder private var panelContent: some View {
    if !error.isEmpty { NessieNotice(error, tone: .danger).nessiePageMargin() }
    switch panel {
    case .schedule: ReachSchedulePanel(item: item, date: $edit.date)
    case .sendBack: ReachSendBackPanel(note: $note, everyWaiting: $every, others: others)
    case .history: ReachVersions(api: api, path: path)
    case .reasons:
      ReachReasonsPanel(item: item) { href in showsPanel = false; navigate(href) }
    case .signature:
      ReachSignaturePanel(signature: signature) { choice in
        Task {
          await signature.choose(choice, api: api, address: sender?["address"].text ?? "")
          showsPanel = false
        }
      }
    }
  }

  // MARK: - Reading and answering

  @MainActor private func follow() async {
    await reload()
    while !Task.isCancelled {
      do { try await Task.sleep(for: .seconds(status == "sending" ? 4 : 30)) } catch { return }
      if savable { await save() }
      if !busy { await reload() }
    }
  }

  @MainActor private func retry() async {
    if savable { await save() }
    await reload()
  }

  @MainActor private func reload() async {
    let scope = grant
    let read = UUID()
    latestRead = read
    do {
      let latest = try await api.get(path)
      try Task.checkCancellation()
      guard read == latestRead, grant == scope, api.isActive else { return }
      if !admitted { senders = []; media = .null; others = 0 }
      edit.accept(latest); admittedGrant = scope; error = ""
      see(latest)
      if latest["channel"].text == "email" {
        do {
          // The addresses this person may send from, their own mailboxes among them.
          let available = try await api.get("/api/v1/comms/outbox/email-senders")["senders"].items
          guard read == latestRead, !Task.isCancelled, grant == scope else { return }
          senders = available
        } catch {
          guard read == latestRead, !Task.isCancelled, grant == scope else { return }
          senders = []; self.error = error.localizedDescription
        }
      }
      if latest["requestId"] != .null && latest["agent"] != .null {
        let request = try? await api.get("/api/v1/comms/outbox/requests/" + latest["requestId"].text)
        guard read == latestRead, !Task.isCancelled, grant == scope else { return }
        others = max(0, (request?["counts"]["to_review"].count ?? 0) - 1)
      }
    } catch {
      guard read == latestRead, !Task.isCancelled, grant == scope else { return }
      if ReachOutboxEdit.denied(error) || !api.isActive { edit.clear(); admittedGrant = nil; senders = [] }
      self.error = error.localizedDescription
    }
  }

  /// The list shows this version as seen at once; the server is told once.
  @MainActor private func see(_ latest: ChatValue) {
    let version = max(1, latest["contentVersion"].count)
    guard latest["seen"] != .flag(true) && seenVersion < version else { return }
    seenVersion = version
    queue.markSeen(id, contentVersion: version)
    Task { _ = try? await api.get(path + "/seen", "POST", [:]) }
  }

  @MainActor private func checkMedia() async {
    let scope = grant
    mediaError = ""
    guard admitted && email && ["scheduled", "to_review"].contains(status) else { media = .null; return }
    do {
      try await Task.sleep(for: .milliseconds(250))
      let result = try await api.get("/api/v1/comms/email-media/check", "POST", ["body": words])
      try Task.checkCancellation()
      guard grant == scope else { return }
      media = result
    } catch { if !Task.isCancelled { mediaError = error.localizedDescription } }
  }

  @MainActor private func loadSignature() async {
    let signs = email && ["to_review", "scheduled"].contains(status)
    await signature.load(
      api, account: signs ? sender?["signatureAccountId"].text ?? "" : "", address: sender?["address"].text ?? "")
  }

  private func said(_ error: Error) -> String {
    (error as? ChatFailure)?.code == "OUTBOX_RECIPIENTS_INVALID"
      ? reachText("b.message.invalidAddresses") : error.localizedDescription
  }

  @MainActor private func save() async {
    do {
      let saved = try await edit.flush(api, path: path)
      queue.applyUpdatedItem(saved, criteria: reachCriteria(parameters))
      saveError = ""
    } catch {
      guard !Task.isCancelled else { return }
      saveError = said(error)
      // Someone else changed it: reading it again shows both versions.
      if (error as? ChatFailure)?.code == "OUTBOX_REVISION_CONFLICT" { saveError = ""; await reload() }
    }
  }

  private func perform(_ action: String) {
    guard admitted && !busy && item["canChange"].yes else { return }
    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
    let scope = grant
    busy = true
    Task {
      defer { busy = false }
      do {
        let approved = edit.draft
        let saved = try await edit.flush(api, path: path)
        guard grant == scope && admitted else { return }
        guard edit.conflict == nil && !edit.dirty && item["canChange"].yes && saved.id == id
          && item["revision"] == saved["revision"] && edit.draft == approved else {
          error = reachText("b.problem.conflict"); return
        }
        error = ""; saveError = ""
        var input: [String: Any] = ["expectedRevision": item["revision"].count]
        if ["send", "schedule"].contains(action) { input["message"] = ReachOutboxEdit.payload(edit.draft) }
        if action == "schedule" { input["sendAt"] = ISO8601DateFormatter().string(from: edit.date) }
        if action == "send-back" { input["note"] = note; input["everyWaiting"] = every && others > 0 }
        let result = try await api.get(path + "/" + action, "POST", input)
        guard grant == scope && admitted else { return }
        edit.accept(result); showsPanel = false; note = ""
        queue.applyUpdatedItem(result, criteria: reachCriteria(parameters))
        leave(after: action, everyWaiting: input["everyWaiting"] as? Bool == true)
      } catch {
        busy = false
        guard grant == scope else { return }
        await reload()
        self.error = said(error)
      }
    }
  }

  /// An answered message makes room for the next one that waits.
  private func leave(after action: String, everyWaiting: Bool) {
    var criteria = reachCriteria(parameters)
    if action == "unschedule" {
      criteria["view"] = "to_review"; criteria.removeValue(forKey: "delivery")
      navigate(reachURL(reachBox + "/" + id, criteria))
    } else if action == "send-back" && everyWaiting {
      criteria["view"] = "with_agent"; criteria.removeValue(forKey: "delivery")
      navigate(reachURL(reachBox, criteria))
    } else if ["send", "schedule", "skip", "send-back"].contains(action) {
      let next = ReachOutboxSession.scoped(api).adjacent(id, criteria: criteria)
      navigate(reachURL(reachBox + (next.map { "/" + $0 } ?? ""), criteria))
    }
  }
}

/// A new draft restarts the wait before it is saved; so does the moment it becomes possible to save it.
private struct ReachSaveKey: Equatable {
  let draft: [String: ChatValue]
  let ready: Bool
}
