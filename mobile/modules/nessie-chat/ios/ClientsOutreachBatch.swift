import SwiftUI

struct ReachBatch: View {
  @ObservedObject var api: ChatAPI
  let id: String
  let navigate: (String) -> Void
  @State private var batch = ChatValue.null
  @State private var rights = ReachRights()
  @State private var editing = false
  @State private var reviewing = false
  @State private var deliveryRead = 0
  @State private var loadRequest = UUID()
  @State private var admittedGrant: ClientsGrant?
  @State private var cancelling = false
  @State private var busy = false
  @State private var error = ""
  var path: String { reachRoot + "/batches/" + id }
  var status: String { batch["status"].text }
  private var grant: ClientsGrant { ClientsGrant(api) }
  private var admitted: Bool { admittedGrant == grant && api.isActive }
  var endpoint: ChatValue { rights.endpoints.first { $0.id == batch["endpoint"].id } ?? .null }
  var editable: Bool { ["draft", "proposed"].contains(status) }
  var writer: Bool { rights.admin || endpoint["canManage"].yes }
  var sender: Bool {
    endpoint["canReply"].yes && endpoint["status"].text == "active" &&
      (status != "proposed" || endpoint["canManage"].yes) && endpoint["whatsAppTemplateSender"] != .flag(false)
  }

  /// Messages are going or waiting to: stopping it is not the same as never having sent it.
  var going: Bool { status == "sending" || status == "paused" }
  var blocked: String {
    if sender { return "" }
    return reachText(endpoint["status"].text == "active" ? "r.errors.OUTREACH_NOT_AUTHORIZED"
      : "r.errors.OUTREACH_SENDER_UNAVAILABLE")
  }

  @ViewBuilder private var setup: some View {
    Section {
      LabeledContent(reachText("r.table.status"), value: reachText("r.status." + status))
      Text(reachStatusSentence(batch)).font(.footnote).foregroundStyle(.secondary)
      if status == "proposed" { Text(reachText("r.setup.proposedNotice")) }
      if status == "approved" {
        let count = batch["counts"]["recipients"].count
        Text(reachCount("r.setup.scheduledNotice", count)
          .replacingOccurrences(of: "{{when}}", with: reachWhen(batch["scheduledFor"])))
      }
      LabeledContent(reachText("r.setup.channel"), value: batch["endpoint"] == .null
        ? reachText("r.table.channelGone", ["channel": reachText("r.channels." + batch["channel"].text)])
        : batch["endpoint"].label)
      LabeledContent(reachText("r.purpose.label"), value: reachText("r.purpose." + batch["purpose"].text))
      if let date = reachDate(batch["scheduledFor"].text) {
        LabeledContent(reachText("r.setup.whenAt"), value: date.formatted())
      }
      if !batch["body"].text.isEmpty {
        if !batch["subject"].text.isEmpty { Text(batch["subject"].text).bold() }
        if batch["channel"].text == "email" {
          ReachReadEmail(api: api, words: batch["body"].text)
        } else { Text(batch["body"].text) }
      }
      if !batch["templateId"].text.isEmpty {
        Button(reachText("r.message.template")) { navigate(reachHome + "/templates/" + batch["templateId"].text) }
      }
      if editable && writer { Button(reachText("t.grid.edit")) { editing = true } }
      if editable && (writer || endpoint["canReply"].yes) {
        Button(reachText("r.setup.review")) { reviewing = true }
      }
    }
  }

  var body: some View {
    ThemedList {
      if !error.isEmpty { ReachFailure(message: error) { Task { await load() } } }
      if admitted && batch != .null {
        if editable || status == "approved" {
          setup
        } else {
          ReachDelivery(api: api, path: path, batch: batch, endpoint: endpoint, canResume: sender,
            refresh: deliveryRead, resume: { Task { await act("resume") } }, navigate: navigate)
        }
        if batch["cancelRequested"].yes {
          if !["sending", "paused"].contains(status) { Text(reachText("r.delivery.stopping")) }
        } else if (writer || endpoint["canReply"].yes) &&
          (editable || ["approved", "sending", "paused"].contains(status)) {
          Button(reachText(going ? "r.cancel.stop" : "r.actions.cancelBatch"), role: .destructive) {
            cancelling = true
          }
        }
      } else if error.isEmpty { ProgressView() }
    }.disabled(busy)
    .navigationTitle(!admitted || batch.label.isEmpty ? reachText("r.home.title") : batch.label)
    .task(id: grant) { await load() }.refreshable { await load() }
    .task(id: [status, batch["scheduledFor"].text]) {
      guard ["approved", "sending"].contains(status) else { return }
      while !Task.isCancelled {
        let dueIn = reachDate(batch["scheduledFor"].text)?.timeIntervalSinceNow ?? 0
        let interval = status == "approved" ? min(30, max(4, dueIn)) : 4
        do { try await Task.sleep(for: .seconds(interval)) } catch { return }
        await load()
      }
    }
    .confirmationDialog(reachText(going ? "r.cancelStopTitle" : "r.cancel.title", ["name": batch.label]),
      isPresented: $cancelling, titleVisibility: .visible) {
      Button(reachText(going ? "r.cancel.stop" : "r.actions.cancelBatch"), role: .destructive) {
        Task { await act("cancel") }
      }
      Button(reachText("r.cancel.keep"), role: .cancel) {}
    } message: {
      Text(going ? reachCount("r.cancel.goingBody", batch["counts"]["pending"].count) : reachText("r.cancel.body"))
    }
    .sheet(isPresented: $editing, onDismiss: reload, content: {
      NavigationStack {
        ReachBatchForm(api: api, rights: rights, batch: batch, initialList: "",
          navigate: { editing = false; navigate($0) },
          saved: { batch = $0; editing = false })
      }.disabled(!admitted || !writer)
    })
    .sheet(isPresented: $reviewing, onDismiss: reload, content: {
      NavigationStack {
        ReachReview(api: api, path: path, blocked: blocked) { batch = $0; reviewing = false }
      }
        .disabled(!admitted || !writer && !endpoint["canReply"].yes)
    })
  }
  private func reload() { Task { await load() } }

  @MainActor private func load() async {
    let scope = grant
    let request = UUID()
    loadRequest = request
    do {
      async let detail = api.get(path)
      async let access = ReachRights.read(api)
      let (current, permissions) = try await (detail, access)
      guard loadRequest == request, !Task.isCancelled, grant == scope, api.isActive else { return }
      rights = permissions
      if !admitted || current["revision"].count >= batch["revision"].count { batch = current }
      admittedGrant = scope
      deliveryRead += 1
      error = ""
    } catch {
      guard loadRequest == request, !Task.isCancelled, grant == scope else { return }
      if ReachOutboxEdit.denied(error) || !api.isActive {
        batch = .null; rights = ReachRights(); admittedGrant = nil; editing = false; reviewing = false
      }
      self.error = (error as? ChatFailure)?.status == 404 ? reachText("r.batch.notFound")
        : reachRefusal(error, reachText("r.batch.loadFailed"))
    }
  }
  @MainActor private func act(_ action: String) async {
    guard admitted && !busy else { return }
    let scope = grant
    busy = true
    defer { busy = false }
    do {
      let next = try await api.get(path + "/" + action, "POST", [:])
      if grant == scope && admitted { batch = next; error = "" }
    } catch {
      if grant == scope {
        await load()
        self.error = reachRefusal(error, reachText(action == "cancel" ? "r.cancel.failed" : "r.delivery.resumeFailed"))
      }
    }
  }
}
