import SwiftUI
import NessieUI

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
  /** The campaign's mailbox may be one the reader cannot send from; it is still what is chosen. */
  private var offeredSenders: [ChatValue] {
    let senders = store.rows("senders")
    let chosen = campaign["sender"]
    if chosen == .null || senders.contains(where: { $0["connectionId"].text == chosen["connectionId"].text }) {
      return senders
    }
    return [chosen] + senders
  }
  var body: some View {
    ThemedList {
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
        store.perform(newsletterText("delete.failed")) {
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
        if let list = store.rows("lists").first(where: { $0.id == campaign["listId"].text }) {
          Text(newsletterText("setup.listCount", ["count": list["count"].count.formatted()])).font(.caption)
        }
      } else {
        Text(newsletterText("setup.isResend"))
        let resend = campaign["resend"]
        let who = resend["newPeople"].yes && resend["unopened"].yes ? "both"
          : resend["newPeople"].yes ? "newPeople" : "unopened"
        Text(newsletterText("setup.resendTo." + who, ["list": listName])).font(.caption)
      }
      NewsletterChoices(title: "setup.sender", value: campaign["sender"]["connectionId"].text,
        options: [("",newsletterText("setup.chooseSender"))]
          + offeredSenders.map { ($0["connectionId"].text,clientsSenderLabel($0)) }) {
          store.change("senderConnectionId",newsletterNullable($0))
        }
      NewsletterField(
        key: "setup.senderName", initial: campaign["fromName"].text, limit: 100, group: "setup.sender"
      ) { store.change("fromName",$0) }
      NewsletterField(key: "setup.subjectLine", initial: campaign["subject"].text, limit: 200) { store.change("subject",$0) }
      NewsletterField(key: "setup.previewText", initial: campaign["previewText"].text, limit: 200) { store.change("previewText",$0) }
      NewsletterChoices(title: "setup.followUp.title", value: campaign["agentId"].text,
        options: [("", inheritedAgent)] + store.rows("agents").map { ($0.id,$0.label) }) {
          store.change("agentId",newsletterNullable($0))
        }
    }.disabled(!draft)
    if campaign["hasContent"].yes, campaign["content"] != .null {
      Button { store.open(store.location.path + "/content?preview=1") } label: {
        NewsletterThumbnail(store: store, name: campaign.id + "|" + String(campaign["content"].hashValue)) {
          (campaign["content"], campaign["sendContext"])
        }
      }
      .buttonStyle(.plain)
      .accessibilityLabel(newsletterText("actions.preview"))
    }
    if draft {
      Button(newsletterText(campaign["hasContent"].yes ? "setup.editEmail" : "setup.writeEmail")) {
        store.open(store.location.path + "/content")
      }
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
      store.perform(newsletterText("setup.testFailed")) {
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
        store.perform(newsletterText("setup.unscheduleFailed")) {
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
      ProgressView(value: Double(counts["sent"].count + counts["failed"].count),
        total: Double(max(1, counts["recipients"].count)))
      if counts["failed"].count >= 1 {
        Text(newsletterText("report.failedSoFar", ["count": counts["failed"].count.formatted()])).foregroundStyle(.red)
      }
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
      if auth["status"].text == "active" && campaign["paused"] == .null {
        Text(newsletterText("report.goingOut")).foregroundStyle(.secondary)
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
  /// The web's `FirstDayChart`: opens and clicks hour by hour.
  private func firstDay(_ hours: [ChatValue]) -> some View {
    let after = { (key: String, hour: ChatValue) in newsletterText(key, ["count": hour["hour"].count.formatted()]) }
    return NessieSeriesChart(
      newsletterText("report.firstDay"), categories: hours.map { after("report.hourTick", $0) },
      series: [("opens", NessieTone.accent), ("clicks", .success)].map { field, tone in
        NessieChartSeries(
          newsletterText("report." + field), tone: .status(tone), values: hours.map { Double($0[field].count) })
      },
      shape: .area, curve: .smooth, placeNames: hours.map { after("report.hourAfter", $0) })
  }
  @ViewBuilder private func activity(_ data: ChatValue, justSent: Bool) -> some View {
    if !justSent {
      Section(newsletterText("report.firstDay")) {
        firstDay(data["firstDay"].items)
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
