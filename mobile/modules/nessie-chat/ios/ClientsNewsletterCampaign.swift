import SwiftUI
import Charts

enum NewsletterAction: String, Identifiable {
  case send, schedule, duplicate, resend, resume
  var id: Self { self }
}

struct NewsletterCampaign: View {
  @ObservedObject var store: NewsletterStore
  @State private var action: NewsletterAction?
  @State private var deleting = false
  private var campaign: ChatValue { store.item }
  private var status: String { campaign["status"].text }
  private var draft: Bool { status == "draft" }
  private var listName: String {
    store.rows("lists").first { $0.id == campaign["listId"].text }?.label ?? newsletterText("resend.theList")
  }
  var body: some View {
    List {
      Text(newsletterText("status." + status))
      if let original = UUID(uuidString: campaign["resend"]["of"].text) {
        Button(newsletterText("report.isResendOf")) { store.openItem(original.uuidString.lowercased()) }
      }
      if draft || status == "scheduled" { setup }
      else {
        Text(campaign["subject"].text)
        newsletterTabs(store, [("overview","report.tabs.overview"),("recipients","report.tabs.recipients")], "overview")
        if store.location.query("tab") == "recipients" { NewsletterPeople(store: store, form: false) }
        else { report }
      }
      Button(newsletterText("actions.viewEmail")) { store.open(store.location.path + "/content?preview=1") }
        .disabled(!campaign["hasContent"].yes)
      Button(newsletterText("actions.duplicate")) { action = .duplicate }
      if draft { Button(newsletterText("actions.delete"), role: .destructive) { deleting = true } }
    }
    .sheet(item: $action) {
      NewsletterCampaignAction(store: store, action: $0, listName: listName)
        .opacity(store.ready ? 1 : 0).disabled(!store.ready).accessibilityHidden(!store.ready)
    }
    .confirmationDialog(newsletterText("delete.title", ["name":campaign.label]), isPresented: $deleting, titleVisibility: .visible) {
      Button(newsletterText("actions.delete"), role: .destructive) {
        store.perform {
          try await store.api.get(store.base, "DELETE", ["delete":true])
          store.open("/comms/newsletter")
        }
      }
    } message: { Text(newsletterText("delete.body")) }
    .refreshable { await store.refresh() }
  }
  @ViewBuilder private var setup: some View {
    NewsletterField(key: "new.name", initial: campaign.label, limit: 120, required: true) { store.change("name",$0) }
    Group {
      if campaign["resend"] == .null {
        NewsletterChoices(title: "setup.recipients", value: campaign["listId"].text,
          options: [("", newsletterText("setup.chooseList"))] + store.rows("lists").map { ($0.id,$0.label) }) {
            store.change("listId",newsletterNullable($0))
          }
      } else { Text(newsletterText("setup.isResend")) }
      NewsletterChoices(title: "setup.sender", value: campaign["sender"]["connectionId"].text,
        options: [("",newsletterText("setup.chooseSender"))] + store.rows("senders").map { ($0["connectionId"].text,$0["address"].text) }) {
          store.change("senderConnectionId",newsletterNullable($0))
        }
      NewsletterField(key: "setup.senderName", initial: campaign["fromName"].text, limit: 100) { store.change("fromName",$0) }
      NewsletterField(key: "setup.subjectLine", initial: campaign["subject"].text, limit: 200) { store.change("subject",$0) }
      NewsletterField(key: "setup.previewText", initial: campaign["previewText"].text, limit: 200) { store.change("previewText",$0) }
      NewsletterChoices(title: "setup.followUp.title", value: campaign["agentId"].text,
        options: [("", inheritedAgent)] + store.rows("agents").map { ($0.id,$0.label) }) {
          store.change("agentId",newsletterNullable($0))
        }
    }.disabled(!draft)
    if draft {
      Button(newsletterText(campaign["hasContent"].yes ? "setup.editEmail" : "setup.writeEmail")) { store.open(store.location.path + "/content") }
    }
    if store.rows("senders").isEmpty {
      Button(newsletterText("setup.noSenderLink")) { store.open("/admin/email-addresses") }
    }
    if store.records["settings"]?["postalAddress"].text.isEmpty == true {
      Text(newsletterText("setup.noPostalAddress"))
      Button(newsletterText("setup.noPostalAddressLink")) { store.open("/comms/newsletter?tab=settings") }
    }
    let testable = !campaign["fromName"].text.isEmpty && campaign["sender"] != .null
      && !campaign["subject"].text.isEmpty && campaign["hasContent"].yes
    Button(newsletterText("setup.sendTest")) {
      store.perform {
        let result = try await store.api.get(store.base + "/test", "POST", ["language":newsletterText("native.languageCode")])
        store.notice = newsletterText("setup.testSent", ["email":result["sentTo"].text])
      }
    }.disabled(!testable)
    if draft {
      let listReady = store.rows("lists").contains { $0.id == campaign["listId"].text } || campaign["resend"] != .null
      let needed = [(listReady,"recipients"),(campaign["sender"] != .null && !campaign["fromName"].text.isEmpty,"sender"),
                    (!campaign["subject"].text.isEmpty,"subject"),(campaign["hasContent"].yes,"content")]
        .filter { !$0.0 }.map { newsletterText("setup.steps." + $0.1) }
      if !needed.isEmpty { Text(newsletterText("setup.notReady", ["steps":needed.formatted(.list(type:.and))])) }
      Group {
        Button(newsletterText("setup.schedule")) { action = .schedule }
        Button(newsletterText("setup.send")) { action = .send }
      }.disabled(!testable || !listReady)
    } else {
      Text(newsletterText(campaign["resend"] == .null ? "setup.scheduledNotice" : "setup.scheduledNoticeResend",
        ["count": campaign["counts"]["recipients"].count.formatted(), "list":listName, "when":newsletterDate(campaign["scheduledFor"].text)]))
      Button(newsletterText("setup.unschedule")) {
        store.perform {
          try await store.api.get(store.base + "/unschedule", "POST", [:])
          await store.refresh()
        }
      }
    }
  }
  private var inheritedAgent: String {
    let follow = store.records["settings"]?["followUp"] ?? .null
    let list = follow["byList"][campaign["listId"].text].text
    let id = list.isEmpty ? follow["defaultAgentId"].text : list
    guard let agent = store.rows("agents").first(where: { $0.id == id }) else { return newsletterText("setup.followUp.nobody") }
    return newsletterText(list.isEmpty ? "setup.followUp.fromDefault" : "setup.followUp.fromList", ["name":agent.label])
  }
  @ViewBuilder private var report: some View {
    let counts = campaign["counts"]
    let data = store.records["report"] ?? .null
    let auth = store.records["authorization"] ?? .null
    if status == "sending" {
      Text(newsletterText("status.sentSoFar", ["sent":counts["sent"].count.formatted(), "total":counts["recipients"].count.formatted()]))
      ProgressView(value: Double(counts["sent"].count + counts["failed"].count), total: Double(max(1, counts["recipients"].count)))
      if auth["status"].text == "required" {
        Text(newsletterText("resume.required"))
        Button(newsletterText("resume.action")) { action = .resume }
          .disabled(auth["pendingRecipients"].count == 0 || auth["deliveryInProgress"].yes || campaign["sender"] == .null)
      } else if auth["status"].text != "active" { Text(newsletterText("resume.unavailable")) }
      if auth["status"].text == "active", campaign["paused"] != .null {
        Text(newsletterText("report.paused." + campaign["paused"]["reason"].text, ["when":newsletterDate(campaign["paused"]["until"].text)]))
        if campaign["paused"]["reason"].text == "senderUnavailable" {
          Button(newsletterText("setup.noSenderLink")) { store.open("/admin/email-addresses") }
        }
      }
    } else {
      let metrics = NewsletterMetrics(counts:counts)
      let finished = newsletterInstant(campaign["completedAt"].text) ?? newsletterInstant(campaign["sentAt"].text)
      let justSent = counts["opened"].count == 0 && counts["clicked"].count == 0 && metrics.left == 0
        && (finished.map { Date().timeIntervalSince($0) < 86_400 } ?? false)
      Text(newsletterText("report.sentLine", ["when":newsletterDate(campaign["sentAt"].text), "list":listName,
                                               "count":counts["recipients"].count.formatted()]))
      engagement(metrics, justSent:justSent)
      LabeledContent(newsletterText("report.delivered"), value:newsletterText("report.deliveredValue",
        ["count":metrics.delivered.formatted(), "total":counts["recipients"].count.formatted()]))
      if counts["failed"].count > 0 { LabeledContent(newsletterText("report.failed"), value:counts["failed"].count.formatted()) }
      if case .object(let reasons) = data["skipped"] {
        ForEach(reasons.keys.sorted(), id: \.self) { reason in
          if let count = reasons[reason]?.count, count > 0 { Text(newsletterText("skipped." + reason, ["count":count.formatted()])) }
        }
      }
      activity(data, justSent:justSent)
      if case .object(let reasons) = data["unsubscribeReasons"], !reasons.isEmpty {
        Section(newsletterText("report.reasons")) {
          ForEach(reasons.keys.sorted(), id: \.self) { key in
            LabeledContent(newsletterText("reasons." + key), value: (reasons[key]?.count ?? 0).formatted())
          }
        }
      }
      let chat = data["followUpConversation"]
      let follow = store.records["settings"]?["followUp"] ?? .null
      let id = [campaign["agentId"],follow["byList"][campaign["listId"].text],follow["defaultAgentId"]].first { !$0.text.isEmpty }
      if let agent = store.rows("agents").first(where: { $0["id"] == id }) {
        Text(newsletterText("report.followUpLine", ["name":agent.label]))
        if chat != .null {
          Button(newsletterText("report.openConversation", ["name":agent.label])) { store.open("/channels/" + chat["channelId"].text + "/threads/" + chat["threadId"].text) }
        } else { Text(newsletterText("report.notToldYet")) }
      } else { Text(newsletterText("report.noFollowUp")) }
      let audience = data["resendAudience"]
      if audience["newPeople"].count + audience["unopened"].count > 0 {
        Button(newsletterText("actions.resend")) { action = .resend }
      }
      let children = store.rows("campaigns").filter { $0["resend"]["of"].text == campaign.id }
      if !children.isEmpty {
        Section(newsletterText("report.resends")) {
          ForEach(children, id: \.id) { child in Button(child.label) { store.openItem(child.id) } }
        }
      }
    }
  }
  @ViewBuilder private func engagement(_ metrics: NewsletterMetrics, justSent: Bool) -> some View {
    let counts = metrics.counts
    if justSent { Text(newsletterText("report.justSent")) }
    else {
      ForEach(["opened","clicked"], id: \.self) { metric in
        let average = NewsletterMetrics.average(metric, in:store.rows("campaigns"))
        LabeledContent(newsletterText("outcomes." + metric), value:metrics.rate(metric).formatted(.percent.precision(.fractionLength(1))))
        Text(newsletterText("report." + metrics.comparison(metric, with:average), ["average":average.formatted(.percent.precision(.fractionLength(1)))]))
      }
      LabeledContent(newsletterText("outcomes.bounced"), value:counts["bounced"].count.formatted())
      Text(newsletterText("report.bouncedDetail", ["rate":metrics.rate("bounced").formatted(.percent.precision(.fractionLength(1)))]))
      LabeledContent(newsletterText("outcomes.unsubscribed"), value:metrics.left.formatted())
      Text(newsletterText(metrics.left == 0 ? "report.nobodyLeft" : "report.leftDetail",
        ["fromList":counts["unsubscribedList"].count.formatted(), "all":counts["unsubscribedAll"].count.formatted()]))
    }
  }
  @ViewBuilder private func activity(_ data: ChatValue, justSent: Bool) -> some View {
    if !justSent {
      Section(newsletterText("report.firstDay")) {
        Chart {
          ForEach(data["firstDay"].items, id: \.self) { hour in
            ForEach(["opens","clicks"], id: \.self) { metric in
              let label = newsletterText(metric == "opens" ? "table.opened" : "table.clicked")
              let elapsed = Duration.seconds(hour["hour"].count * 3600).formatted(.units(allowed: [.hours], width: .wide))
              LineMark(x: .value(newsletterText("report.afterSending"), hour["hour"].count),
                       y: .value(label, hour[metric].count))
                .foregroundStyle(by: .value(newsletterText("table.status"), label))
                .accessibilityLabel(Text([label, elapsed, newsletterText("report.afterSending")].joined(separator: ", ")))
                .accessibilityValue(Text(hour[metric].count.formatted()))
            }
          }
        }.accessibilityLabel(newsletterText("report.firstDay")).frame(height: 160)
      }
    }
    if !data["links"].items.isEmpty {
      Section(newsletterText("report.links")) {
        ForEach(data["links"].items, id: \.self) { link in
          VStack(alignment:.leading) {
            if !link["label"].text.isEmpty { Text(link["label"].text) }
            Text(link["url"].text)
            LabeledContent(newsletterText("report.peopleClicked"), value:link["clickedUnique"].count.formatted())
            LabeledContent(newsletterText("report.totalClicks"), value:link["clicksTotal"].count.formatted())
          }
        }
      }
    }
  }
}

struct NewsletterCampaignAction: View {
  @ObservedObject var store: NewsletterStore
  let action: NewsletterAction
  let listName: String
  var source: ChatValue? = nil
  private var campaign: ChatValue { source ?? store.item }
  private var base: String { newsletterAPI + "/campaigns/" + campaign.id }
  @Environment(\.dismiss) private var dismiss
  @State private var value = ""
  @State private var date = Date().addingTimeInterval(3600)
  @State private var unopened = false
  @State private var newPeople = false
  @State private var audience: ChatValue = .null
  @State private var authorization: ChatValue = .null
  @State private var error = ""
  @State private var busy = false
  @State private var attempt = 0
  @State private var statusVerified = false
  @State private var statusUnavailable = false
  private var resolving: Bool { action == .send || action == .schedule }
  private var delivers: Bool { resolving || action == .resume }
  private var ready: Bool {
    guard !delivers || statusVerified else { return false }
    switch action {
    case .send, .schedule: return audience["state"].text == "ready" && audience["recipients"].count > 0 && (action == .send || date > Date())
    case .resume: return authorization["status"].text == "required" && authorization["pendingRecipients"].count > 0
      && !authorization["deliveryInProgress"].yes && campaign["sender"] != .null
    case .resend: return (unopened || newPeople) && !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && value.count <= 200
    case .duplicate: return !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && value.count <= 120
    }
  }
  var body: some View {
    NavigationStack {
      Form {
        if delivers && !statusVerified {
          if statusUnavailable {
            Text(newsletterText("native.statusUnknown"))
            Button(newsletterText("native.checkStatus")) { attempt += 1 }
          } else { ProgressView() }
        } else if resolving {
          if audience["state"].text != "ready" {
            Text(newsletterText(audience == .null ? "audience.starting" : "audience.reading",
              ["looked":audience["looked"].count.formatted(), "total":audience["total"].count.formatted()]))
          } else if audience["recipients"].count == 0 { Text(newsletterText("audience.nobodyOnList")) }
          else { Text(newsletterText(campaign["resend"] == .null ? "send.body" : "send.bodyResend",
            ["subject":campaign["subject"].text, "list":listName, "count":audience["recipients"].count.formatted()])) }
          if case .object(let skips) = audience["skipped"] {
            ForEach(skips.keys.sorted(), id: \.self) { key in
              if let count = skips[key]?.count, count > 0 {
                Text(newsletterText("skipped." + key, ["count":count.formatted()]))
              }
            }
          }
          if action == .schedule {
            DatePicker(newsletterText("schedule.when"), selection: $date, in: Date()...)
            Text(newsletterText("schedule.fixedNow"))
          } else { Text(newsletterText("send.irreversible")) }
        } else if action == .resume {
          Text(newsletterText("resume.confirmation", ["count":authorization["pendingRecipients"].count.formatted()]))
          LabeledContent(newsletterText("resume.email"), value: campaign["subject"].text)
          LabeledContent(newsletterText("resume.sender"), value: campaign["sender"]["address"].text)
          Text(newsletterText("resume.history"))
        } else if action == .resend {
          Text(newsletterText("resend.lead"))
          let count = store.records["report"]?["resendAudience"] ?? .null
          Toggle(newsletterText("resend.newPeople", ["count":count["newPeople"].count.formatted(), "list":listName]), isOn: $newPeople)
            .disabled(count["newPeople"].count == 0)
          Toggle(newsletterText("resend.unopened", ["count":count["unopened"].count.formatted()]), isOn: $unopened)
            .disabled(count["unopened"].count == 0)
          TextField(newsletterText("resend.subject"), text: $value)
        } else { TextField(newsletterText("new.name"), text: $value) }
        if !error.isEmpty {
          Text(error).foregroundStyle(.red)
          if resolving && statusVerified { Button(newsletterText("actions.retry")) { attempt += 1 } }
        }
        if !delivers || statusVerified {
          Button(newsletterText(action == .resend ? "resend.keepDraft" : action.rawValue + ".confirm",
            ["count":audience["recipients"].count.formatted()])) { submit() }.disabled(!ready)
        }
      }.disabled(busy).interactiveDismissDisabled(busy)
      .navigationTitle(newsletterText(action.rawValue + ".title"))
      .toolbar { Button(newsletterText("actions.cancel")) { dismiss() }.disabled(busy) }
      .onAppear {
        value = action == .duplicate ? String(newsletterText("duplicate.defaultName", ["name":campaign.label]).prefix(120))
          : newsletterText("resend.subjectPrefill", ["subject":campaign["subject"].text])
      }
      .task(id: attempt) {
        guard delivers else { return }
        audience = .null
        error = ""
        guard await checkStatus(), resolving else { return }
        var restart = true
        do {
          repeat {
            try Task.checkCancellation()
            let result = try await store.api.get(base + "/audience", "POST", restart ? ["restart":true] : [:])
            try Task.checkCancellation()
            audience = result
            restart = false
          } while audience["state"].text == "resolving"
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
      }
    }
  }
  /// A missing reply might follow a committed send. Only these GETs can unlock a new confirmation.
  private func checkStatus() async -> Bool {
    statusVerified = false
    statusUnavailable = false
    do {
      let latest = try await store.api.get(base)
      try Task.checkCancellation()
      guard latest.id == campaign.id else { throw ChatFailure(message: newsletterText("native.statusUnknown")) }
      let status = latest["status"].text
      guard ["draft","scheduled","sending","sent"].contains(status) else {
        throw ChatFailure(message: newsletterText("native.statusUnknown"))
      }
      if action == .resume && status == "sending" {
        let auth = try await store.api.get(base + "/send-authorization")
        try Task.checkCancellation()
        guard ["active","required"].contains(auth["status"].text) else {
          throw ChatFailure(message: newsletterText("resume.unavailable"))
        }
        authorization = auth
        store.records["authorization"] = auth
      }
      store.records["item"] = latest
      if resolving ? status != "draft" : (status != "sending" || authorization["status"].text == "active") {
        dismiss()
        await store.refresh()
        return false
      }
      statusVerified = true
      return true
    } catch {
      if !Task.isCancelled { statusUnavailable = true; self.error = error.localizedDescription }
      return false
    }
  }
  private func submit() {
    guard !busy && ready else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        var input: [String: Any] = [:]
        switch action {
        case .send, .schedule:
          input["language"] = newsletterText("native.languageCode")
          if action == .schedule { input["at"] = ISO8601DateFormatter().string(from: date) }
        case .duplicate: input["name"] = value
        case .resend: input = ["unopened":unopened, "newPeople":newPeople, "subject":value]
        case .resume:
          input = ["expectedEpochId":authorization["epochId"].newsletterJSON, "contentRevision":authorization["contentRevision"].count,
                   "senderAddress":campaign["sender"]["address"].text, "senderConnectionId":campaign["sender"]["connectionId"].text]
        }
        var result = try await store.api.get(base + "/" + action.rawValue, "POST", input)
        while action == .resume && !result["complete"].yes {
          guard UUID(uuidString: result["reviewId"].text) != nil else { throw ChatFailure(message: newsletterText("resume.failed")) }
          input["reviewId"] = result["reviewId"].text
          result = try await store.api.get(base + "/resume", "POST", input)
        }
        dismiss()
        if action == .resend || action == .duplicate { store.openItem(result.id) }
        else { await store.refresh() }
      } catch {
        self.error = error.localizedDescription
        if delivers {
          audience = .null
          _ = await checkStatus()
        }
      }
    }
  }
}
