import SwiftUI

struct NewsletterForm: View {
  @ObservedObject var store: NewsletterStore
  @State private var deleting = false
  @State private var rendered: ClientsRenderedForm?
  @State private var renderError = ""
  private var form: ChatValue { store.item }
  private var tab: String { store.location.query("tab", "form") }
  private var fields: [ChatValue] { form["fields"].items }
  private var names: [ChatValue] { store.rows("properties").filter { $0["isName"].yes && $0["identity"].text != "email" } }
  var body: some View {
    ThemedList {
      if form["blocked"] != .null { Text(newsletterText("forms.blocked." + form["blocked"].text)) }
      else {
        Text(newsletterText("forms.status.open"))
        Text(newsletterText("forms.standing", ["added": form["counts"]["added"].count.formatted(),
          "pending": form["counts"]["pending"].count.formatted()]))
      }
      if form["installation"] != .null {
        Text(newsletterText("forms.installation.live", ["site":form["installation"]["origins"].items.map(\.text).joined(separator: ", "),
                                                        "when":newsletterDate(form["installation"]["lastSeenAt"].text)]))
      } else { Text(newsletterText("forms.installation.none")) }
      newsletterTabs(store, [("form","forms.tabs.form"),("embed","forms.tabs.embed"),("signups","forms.tabs.signups")], "form")
      switch tab {
      case "signups": NewsletterPeople(store: store, form: true)
      case "embed": publication
      default:
        setup
        if let rendered {
          Section(newsletterText("forms.preview.title")) {
            ClientsFormsPreview(html: rendered.preview, words: { newsletterText($0) })
            Text(newsletterText("forms.preview.note")).font(.footnote).foregroundStyle(.secondary)
          }
        } else if !renderError.isEmpty { Text(renderError) }
      }
      if let admin = store.api.adminOrigin,
         let url = URL(string: "/newsletter/subscribe/" + form.id, relativeTo: admin)?.absoluteURL {
        Link(newsletterText("forms.openPage"), destination: url)
      }
      Button(newsletterText("actions.delete"), role: .destructive) { deleting = true }
    }.refreshable { await store.refresh() }
    .task(id: [form, .string(tab), store.records["settings"] ?? .null, .flag(store.ready)]) {
      guard store.ready, tab != "signups", let admin = store.api.adminOrigin else { return }
      do {
        let challenge = store.records["settings"]?["challenge"] ?? .null
        var publicFields: [String: ChatValue] = [:]
        for key in ["id","title","description","buttonLabel","successMessage","language","style"] { publicFields[key] = form[key] }
        publicFields["brandName"] = form["title"]
        publicFields["accepting"] = .flag(form["blocked"] == .null)
        publicFields["fields"] = .array(fields.map {
          guard case .object(var values) = $0 else { return .null }
          values.removeValue(forKey: "propertyKey")
          return .object(values)
        })
        publicFields["challenge"] = form["challenge"].yes && challenge != .null
          ? .object(["siteKey":challenge["siteKey"],"provider":challenge["provider"]]) : .null
        rendered = try ClientsOfflineRenderer.form("signup", .object(publicFields), store.api.endpoint, admin)
        renderError = ""
      } catch { rendered = nil; renderError = newsletterRefusal(error, newsletterText("native.failed")) }
    }
    .confirmationDialog(newsletterText("forms.delete.title", ["name":form.label]), isPresented: $deleting, titleVisibility: .visible) {
      Button(newsletterText("actions.delete"), role: .destructive) {
        store.perform {
          try await store.api.get(store.base, "DELETE", ["delete":true])
          store.open("/comms/newsletter?tab=forms")
        }
      }
    } message: { Text(newsletterText("forms.delete.body")) }
  }
  @ViewBuilder private var publication: some View {
    let blocked = form["blocked"].text
    if !blocked.isEmpty {
      Section {
        Text(newsletterText("forms.embed.blocked", ["reason": newsletterText("forms.blocked." + blocked)]))
        Button(newsletterText("forms.embed.blockedLink")) { store.open(store.location.setting("tab", "form")) }
      }
    }
    if let rendered {
      Section(newsletterText("forms.embed.code.title")) {
        Text(newsletterText("forms.embed.code.help"))
        Text(newsletterText("forms.embed.code." + (form["style"].text == "unstyled" ? "unstyled" : "styled")))
          .font(.footnote).foregroundStyle(.secondary)
        ScrollView(.horizontal) { Text(rendered.embedCode).font(.caption.monospaced()).textSelection(.enabled) }.frame(maxHeight: 160)
        Button(newsletterText("forms.embed.copyCode")) { UIPasteboard.general.string = rendered.embedCode }
      }
      if let url = URL(string: rendered.pageURL) {
        Section(newsletterText("forms.embed.link.title")) {
          Text(newsletterText("forms.embed.link.help")).font(.footnote).foregroundStyle(.secondary)
          ShareLink(item: url) { Text(url.absoluteString) }
        }
      }
      Section(newsletterText("forms.embed.assistant.title")) {
        DisclosureGroup(newsletterText("forms.embed.assistant.show")) { Text(rendered.assistantBrief).textSelection(.enabled) }
        Button(newsletterText("forms.embed.assistant.copy")) { UIPasteboard.general.string = rendered.assistantBrief }
      }
      Section(newsletterText("forms.embed.flow.title")) {
        let mailbox = form["sender"]["address"].text
        Text(newsletterText("forms.embed.flow.help")).font(.footnote).foregroundStyle(.secondary)
        Text(newsletterText("forms.embed.flow.step1"))
        Text(newsletterText("forms.embed.flow.step2",
          ["sender": mailbox.isEmpty ? newsletterText("forms.embed.flow.noSender") : mailbox]))
        Text(newsletterText("forms.embed.flow.step3", ["list": newsletterText("forms.embed.flow.theList")]))
      }
    } else { Text(renderError.isEmpty ? newsletterText("forms.loadFailedOne") : renderError) }
  }
  @ViewBuilder private var setup: some View {
    NewsletterField(key: "forms.new.name", initial: form.label, limit: 120, required: true) { store.change("name", $0) }
    Section(newsletterText("forms.setup.where.title")) {
      NewsletterChoices(title: "forms.setup.list.title", value: form["listId"].text,
        options: store.rows("lists").map { ($0.id,$0.label) }) { store.change("listId",$0) }
      NewsletterChoices(title: "forms.setup.sender.title", value: form["sender"]["connectionId"].text,
        options: [("",newsletterText("forms.setup.sender.choose"))]
          + store.rows("senders").map { ($0["connectionId"].text,clientsSenderLabel($0)) }) {
          store.change("senderConnectionId",newsletterNullable($0))
        }
      if store.rows("senders").isEmpty { Button(newsletterText("forms.setup.sender.connect")) { store.open("/admin/email-addresses") } }
      NewsletterLanguage(value: form["language"].text) { store.change("language",$0) }
    }
    Section(newsletterText("forms.setup.words.title")) {
      NewsletterField(key: "forms.setup.words.heading", initial: form["title"].text, limit: 120, required: true) { store.change("title",$0) }
      NewsletterField(key: "forms.setup.words.description", initial: form["description"].text, limit: 500) { store.change("description",$0) }
      NewsletterField(key: "forms.setup.words.button", initial: form["buttonLabel"].text, limit: 40, required: true) { store.change("buttonLabel",$0) }
      NewsletterField(key: "forms.setup.words.success", initial: form["successMessage"].text, limit: 300) { store.change("successMessage",$0) }
    }
    Section(newsletterText("forms.setup.fields.title")) {
      ForEach(fields.indices, id: \.self) { index in fieldRow(index) }
      if fields.count < 12 && fields.filter({ field in names.contains { $0["key"] == field["propertyKey"] } }).count < 2 {
        Menu(newsletterText("forms.fields.add")) {
          ForEach(names, id: \.self) { property in Button(property.label) { add(property) } }
        }.disabled(names.isEmpty)
      }
    }
    NewsletterChoices(title: "forms.setup.look.style", value: form["style"].text,
      options: ["classic","horizontal","unstyled"].map { ($0,newsletterText("forms.setup.look.styles." + $0 + ".label")) }) { store.change("style",$0) }
    Text(newsletterText("forms.setup.look.styles." + form["style"].text + ".help"))
      .font(.footnote).foregroundStyle(.secondary)
    NewsletterField(key: "forms.setup.after.url", initial: form["redirectUrl"].text, limit: 2000) {
      store.change("redirectUrl",newsletterNullable($0))
    }
    Toggle(newsletterText("forms.setup.channel.title"), isOn: Binding(get: { form["channel"].yes }, set: { store.change("channel",$0) }))
    Toggle(newsletterText("forms.setup.location.record"), isOn: Binding(
      get: { form["recordLocation"].yes }, set: { store.change("recordLocation", $0) }))
    Text(newsletterText("forms.setup.location.recordHelp")).font(.footnote).foregroundStyle(.secondary)
    Toggle(newsletterText("forms.setup.location.ipAddress"), isOn: Binding(
      get: { form["recordIpAddress"].yes }, set: { store.change("recordIpAddress", $0) }))
    Text(newsletterText("forms.setup.location.ipAddressHelp") + " " + newsletterText("forms.setup.location.help"))
      .font(.footnote).foregroundStyle(.secondary)
    Toggle(newsletterText("forms.setup.protection.challenge"), isOn: Binding(get: { form["challenge"].yes }, set: { store.change("challenge",$0) }))
      .disabled(store.records["settings"]?["challenge"] == .null && !form["challenge"].yes)
  }
  private func fieldRow(_ index: Int) -> some View {
    let field = fields[index]
    let email = field["tag"].text == "EMAIL"
    return DisclosureGroup(field.label) {
      NewsletterField(key: "forms.fields.label", initial: field.label, limit: 60, required: true) {
        replace(index, field.changing("label", to: .string($0)))
      }
      if !email {
        NewsletterChoices(title: "forms.fields.property", value: field["propertyKey"].text,
          options: names.map { ($0["key"].text,$0.label) }) { key in
            guard let prop = store.rows("properties").first(where: { $0["key"].text == key }) else { return }
            replace(index, mapped(field, prop))
          }
      }
      Toggle(newsletterText("forms.fields.required"), isOn: Binding(get: { field["required"].yes }, set: {
        replace(index, field.changing("required", to: .flag($0)))
      })).disabled(email)
      ForEach([-1,1], id: \.self) { step in
        Button(newsletterText(step < 0 ? "builder.moveUp" : "builder.moveDown")) {
          var next = fields
          next.swapAt(index,index + step)
          save(next)
        }.disabled(!fields.indices.contains(index + step))
      }
      if !email { Button(newsletterText("forms.remove.confirm"), role: .destructive) { var next = fields; next.remove(at: index); save(next) } }
    }
  }
  private func mapped(_ field: ChatValue, _ property: ChatValue) -> ChatValue {
    let type = property["type"].text
    return field.changing("propertyKey", to: property["key"])
      .changing("kind", to: .string(type == "phone" ? "phone" : type == "enum" ? "choice" : "text"))
      .changing("options", to: type == "enum" ? property["options"] : .array([]))
  }
  private func add(_ property: ChatValue) {
    let raw = property["key"].text.uppercased().replacingOccurrences(of: "[^A-Z0-9_]", with: "_", options: .regularExpression)
      .replacingOccurrences(of: "^[^A-Z]+", with: "", options: .regularExpression)
    let base = raw.count < 2 ? "FIELD" : String(raw.prefix(20))
    let taken = Set(fields.map { $0["tag"].text })
    let tag = ([base] + (2...99).map { base + "_" + String($0) }).first { !taken.contains($0) } ?? "FIELD_X"
    save(fields + [mapped(.object(["tag":.string(tag),"required":.flag(false),"label":.string(property.label),"help":.string("")]), property)])
  }
  private func replace(_ index: Int, _ field: ChatValue) {
    var next = fields
    next[index] = field
    save(next)
  }
  private func save(_ fields: [ChatValue]) { store.change("fields", fields.map(\.json)) }
}
