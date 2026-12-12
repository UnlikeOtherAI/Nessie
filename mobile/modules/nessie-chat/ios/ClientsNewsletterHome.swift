import SwiftUI
import Charts

struct NewsletterHome: View {
  @ObservedObject var store: NewsletterStore
  @State private var create = false
  @State private var created = false
  @State private var duplicate: ChatValue?
  @State private var deletion: ChatValue?
  @State private var query = ""
  private var tab: String { store.location.query("tab", "campaigns") }
  private var isForm: Bool { store.location.query("newForm") == "1" || (store.location.query("new") != "1" && tab == "forms") }
  private var createIntent: String? {
    if store.location.query("newForm") == "1" { return "form" }
    if store.location.query("new") == "1" { return "campaign/" + store.location.query("list") }
    return nil
  }
  var body: some View {
    List {
      newsletterTabs(store, [("campaigns","home.title"), ("performance","home.titles.performance"),
                             ("forms","home.titles.forms"), ("settings","home.titles.settings")], "campaigns")
      switch tab {
      case "settings": NewsletterSettings(store: store)
      case "performance": NewsletterPerformance(store: store)
      case "forms":
        Button(newsletterText("forms.newForm")) { create = true }
        if store.rows("forms").isEmpty { Text(newsletterText("forms.firstTime.body")) }
        ForEach(store.rows("forms"), id: \.id) { row in
          Button { store.openItem(row.id, form: true) } label: {
            VStack(alignment: .leading) {
              Text(row.label)
              Text(newsletterText(row["blocked"] == .null ? "forms.status.open" : "forms.status.blocked")).font(.caption)
            }
          }.contextMenu { Button(newsletterText("actions.delete"), role: .destructive) { deletion = row } }
        }
      default:
        Button(newsletterText("home.newCampaign")) { create = true }
        if store.rows("campaigns").isEmpty { Text(newsletterText("home.firstTime.body")) }
        else {
          TextField(newsletterText("home.search"), text: $query)
            .onSubmit { store.open(store.location.setting("q", query)) }
          NewsletterChoices(title: "home.filterLabel", value: store.location.query("status", "all"),
            options: ["all","draft","scheduled","sent"].map { ($0, newsletterText("home.filters." + $0)) }) {
              store.open(store.location.setting("status", $0))
            }
          if campaigns.isEmpty { Text(newsletterText("home.noMatch")) }
          ForEach(campaigns, id: \.id) { row in
            Button { store.openItem(row.id) } label: {
              VStack(alignment: .leading) {
                Text(row.label)
                Text(newsletterText("status." + row["status"].text)).font(.caption)
                if !row["subject"].text.isEmpty { Text(row["subject"].text).foregroundStyle(.secondary) }
              }
            }.contextMenu {
              Button(newsletterText("actions.duplicate")) { duplicate = row }
              if row["status"].text == "draft" {
                Button(newsletterText("actions.delete"), role: .destructive) { deletion = row }
              }
            }
          }
        }
      }
    }
    .refreshable { await store.refresh() }
    .onChange(of: store.location.query("q"), initial: true) { _, value in query = value }
    .onChange(of: createIntent, initial: true) { _, intent in
      if intent != nil {
        created = false
        create = true
      }
    }
    .sheet(isPresented: $create, onDismiss: {
      if !created && (store.location.query("new") == "1" || store.location.query("newForm") == "1") {
        store.open(store.location.setting("list", ""))
      }
    }) {
      NewsletterCreate(store: store, form: isForm) { created = true }
        .opacity(store.ready ? 1 : 0).disabled(!store.ready).accessibilityHidden(!store.ready)
    }
    .sheet(isPresented: Binding(get: { duplicate != nil }, set: { if !$0 { duplicate = nil } })) {
      if let duplicate {
        NewsletterCampaignAction(store: store, action: .duplicate, listName: "", source: duplicate)
          .opacity(store.ready ? 1 : 0).disabled(!store.ready).accessibilityHidden(!store.ready)
      }
    }
    .confirmationDialog(newsletterText(tab == "forms" ? "forms.delete.title" : "delete.title",
      ["name":deletion?.label ?? ""]), isPresented: Binding(get: { deletion != nil }, set: { if !$0 { deletion = nil } }),
      titleVisibility: .visible, presenting: deletion) { row in
      Button(newsletterText("actions.delete"), role: .destructive) {
        store.perform {
          try await store.api.get(newsletterAPI + (tab == "forms" ? "/forms/" : "/campaigns/") + row.id, "DELETE", ["delete":true])
          await store.refresh()
        }
      }
    } message: { _ in Text(newsletterText(tab == "forms" ? "forms.delete.body" : "delete.body")) }
  }

  private var campaigns: [ChatValue] {
    let filter = store.location.query("status", "all")
    let needle = query.trimmingCharacters(in: .whitespacesAndNewlines)
    func moment(_ row: ChatValue) -> String {
      ["sentAt","scheduledFor","updatedAt"].map { row[$0].text }.first { !$0.isEmpty } ?? ""
    }
    return store.rows("campaigns").filter { row in
      let status = row["status"].text
      return (filter == "all" || status == filter || (status == "sending" && filter == "sent"))
        && (needle.isEmpty || [row.label, row["subject"].text].contains { $0.localizedCaseInsensitiveContains(needle) })
    }.sorted { moment($0) == moment($1) ? $0.id < $1.id : moment($0) > moment($1) }
  }
}

private struct NewsletterPerformance: View {
  @ObservedObject var store: NewsletterStore
  private var range: String { store.location.query("range", "12m") }
  private var sent: [ChatValue] {
    let days = range == "3m" ? 92 : 366
    let from = ISO8601DateFormatter().string(from: Date().addingTimeInterval(-Double(days) * 86400))
    return store.rows("campaigns").filter {
      $0["status"].text == "sent" && (range == "all" || $0["sentAt"].text >= from)
    }.sorted { $0["sentAt"].text < $1["sentAt"].text }
  }
  private func metrics(_ row: ChatValue) -> NewsletterMetrics { NewsletterMetrics(counts:row["counts"]) }
  private func delivered(_ row: ChatValue) -> Int { metrics(row).delivered }
  private func rate(_ row: ChatValue, _ field: String) -> Double {
    metrics(row).rate(field)
  }
  var body: some View {
    NewsletterChoices(title: "performance.rangeLabel", value: range,
      options: ["3m","12m","all"].map { ($0, newsletterText("performance.range." + $0)) }) {
        store.open(store.location.setting("range", $0))
      }
    if sent.isEmpty { Text(newsletterText("performance.empty")) }
    else {
      ForEach(["opened","clicked"], id: \.self) { field in
        let average = NewsletterMetrics.average(field, in:sent)
        LabeledContent(newsletterText(field == "opened" ? "performance.avgOpened" : "performance.avgClicked"),
                       value: average.formatted(.percent.precision(.fractionLength(1))))
        Text(field == "opened" ? newsletterText("performance.sentCount", ["count":sent.count.formatted()])
          : newsletterText("performance.ofDelivered", ["count":sent.reduce(0) { $0 + delivered($1) }.formatted()]))
      }
      LabeledContent(newsletterText("performance.unsubscribed"),
        value:sent.reduce(0) { $0 + metrics($1).left }.formatted())
      Text(newsletterText("performance.unsubscribedDetail",
        ["rate":NewsletterMetrics.average("unsubscribed", in:sent).formatted(.percent.precision(.fractionLength(1)))]))
      if let most = sent.max(by: { metrics($0).left < metrics($1).left }), metrics(most).left > 0 {
        Text(newsletterText("performance.standsOut", ["count":metrics(most).left.formatted(), "left":most.label]))
      }
      Section(newsletterText("performance.trend")) {
        Chart {
          ForEach(sent, id: \.id) { campaign in
            ForEach(["opened", "clicked"], id: \.self) { field in
              let metric = newsletterText("table." + field)
              let dated = newsletterInstant(campaign["sentAt"].text)?.formatted(date: .abbreviated, time: .omitted) ?? ""
              LineMark(x: .value(newsletterText("table.campaign"), campaign["sentAt"].text.prefix(10).description),
                       y: .value(metric, rate(campaign, field)))
                .foregroundStyle(by: .value(newsletterText("table.status"), metric))
                .symbol(.circle)
                .accessibilityLabel(Text([campaign.label, dated, metric].filter { !$0.isEmpty }.joined(separator: ", ")))
                .accessibilityValue(Text(rate(campaign, field).formatted(.percent.precision(.fractionLength(1)))))
            }
          }
        }.chartYAxis {
          AxisMarks { value in
            AxisGridLine()
            AxisValueLabel { if let rate = value.as(Double.self) { Text(rate, format: .percent) } }
          }
        }.accessibilityLabel(newsletterText("performance.trend")).frame(height: 190)
      }
      Section(newsletterText("performance.ranked")) {
        let avgOpen = NewsletterMetrics.average("opened", in:sent)
        let avgClick = NewsletterMetrics.average("clicked", in:sent)
        ForEach(sent.sorted { rate($0,"opened") > rate($1,"opened") }, id: \.id) { row in
          Button { store.openItem(row.id) } label: {
            VStack(alignment:.leading) {
              Text(row.label)
              let list = store.rows("lists").first { $0.id == row["listId"].text }?.label ?? ""
              Text([newsletterDate(row["sentAt"].text),list].filter { !$0.isEmpty }.joined(separator:" · ")).font(.caption)
              ForEach(["opened","clicked"], id:\.self) { key in
                let comparison = metrics(row).comparison(key, with:key == "opened" ? avgOpen : avgClick)
                let percent = rate(row,key).formatted(.percent.precision(.fractionLength(1)))
                LabeledContent(newsletterText("table." + key), value:comparison == "typical" ? percent
                  : percent + " · " + newsletterText(comparison == "above" ? "performance.above" : "performance.below"))
              }
              LabeledContent(newsletterText("table.left"), value:metrics(row).left.formatted())
            }
          }
        }
      }
    }
  }
}

private struct NewsletterCreate: View {
  @ObservedObject var store: NewsletterStore
  let form: Bool
  let didCreate: () -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var name = ""
  @State private var list = ""
  @State private var start = NewsletterStartSelection()
  @State private var brand: ChatValue = .null
  @State private var deleting: ChatValue?
  @State private var language = newsletterText("native.languageCode")
  @State private var templates: [ChatValue] = []
  @State private var pending = false
  @State private var error = ""
  var body: some View {
    NavigationStack {
      Form {
        TextField(newsletterText("new.name"), text: $name)
        NewsletterChoices(title: form ? "forms.new.list" : "new.list", value: list,
          options: [("", newsletterText(form ? "forms.new.ownListUnnamed" : "new.listLater"))]
            + store.rows("lists").map { ($0.id, $0.label) }) { list = $0 }
        if form {
          NewsletterLanguage(value: language) { language = $0 }
        } else {
          NewsletterStartPicker(store: store, selection: $start, templates: templates, campaigns: store.rows("campaigns"),
                                brand: brand) { deleting = $0 }
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        Button(newsletterText(form ? "forms.new.create" : "new.create")) {
          guard !pending else { return }
          pending = true
          Task {
            defer { pending = false }
            do {
              var body: [String: Any] = ["name": name.trimmingCharacters(in: .whitespacesAndNewlines), "listId": newsletterNullable(list)]
              var meta: [String:String] = [:]
              if form { body["language"] = language }
              else if let draft = try start.materialize(brand: brand) {
                body["start"] = ["kind":"content", "content":draft.content.newsletterJSON]
                meta = draft.meta
              }
              else if start.source.hasPrefix("t/") { body["start"] = ["kind":"template", "templateId":String(start.source.dropFirst(2))] }
              else if start.source.hasPrefix("c/") { body["start"] = ["kind":"campaign", "campaignId":String(start.source.dropFirst(2))] }
              else { body["start"] = ["kind":"blank"] }
              let row = try await store.api.get(newsletterAPI + (form ? "/forms" : "/campaigns"), "POST", body)
              if !meta.isEmpty {
                do { try await store.api.get(newsletterAPI + "/campaigns/" + row.id, "PATCH", meta) }
                catch { store.notice = error.localizedDescription }
              }
              didCreate()
              dismiss()
              store.openItem(row.id, form: form)
            } catch { self.error = error.localizedDescription }
          }
        }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.count > 120)
      }.disabled(pending).interactiveDismissDisabled(pending)
      .navigationTitle(newsletterText(form ? "forms.new.title" : "new.title"))
      .toolbar { Button(newsletterText("actions.cancel")) { dismiss() }.disabled(pending) }
      .task {
        let selected = store.location.query("list")
        if store.rows("lists").contains(where: { $0.id == selected }) { list = selected }
        if !form {
          do {
            templates = try await store.api.get(newsletterAPI + "/templates")["templates"].items
            brand = try await store.api.get(newsletterAPI + "/settings")["brand"]
          }
          catch { self.error = error.localizedDescription }
        }
      }
      .confirmationDialog(newsletterText("template.deleteTitle", ["name":deleting?.label ?? ""]),
        isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
        titleVisibility: .visible, presenting: deleting) { target in
          Button(newsletterText("actions.delete"), role: .destructive) {
            pending = true
            Task {
              defer { pending = false }
              do {
                try await store.api.get(newsletterAPI + "/templates/" + target.id, "DELETE", ["delete":true])
                templates.removeAll { $0.id == target.id }
                start = NewsletterStartSelection()
              } catch { self.error = error.localizedDescription }
            }
          }
        } message: { _ in Text(newsletterText("template.deleteBody")) }
    }
  }
}

struct NewsletterLanguage: View {
  let value: String
  let select: (String) -> Void
  var body: some View {
    NewsletterChoices(title: "forms.new.language", value: value, options: newsletterLanguages.map {
      ($0, Locale(identifier: $0).localizedString(forIdentifier: $0) ?? $0)
    }, select: select)
  }
}
