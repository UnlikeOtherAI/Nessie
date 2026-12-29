import NessieUI
import SwiftUI

struct NewsletterSettings: View {
  @ObservedObject var store: NewsletterStore
  @State private var catalogue: ChatValue = .null
  @State private var space = ""
  @State private var spaces: [ChatValue] = []
  @State private var folders: [ChatValue] = []
  @State private var newNetwork = "website"
  @State private var newAddress = ""
  private var settings: ChatValue { store.records["settings"] ?? .null }
  private var alerts: ChatValue { store.records["alerts"] ?? .null }
  private var brand: ChatValue { settings["brand"] }
  private var agents: [(String,String)] { store.rows("agents").map { ($0.id,$0.label) } }
  private func save(_ key: String, _ value: Any) { store.change(key,value,path:newsletterAPI + "/settings",method:"PUT") }
  var body: some View {
    Group {
      Section(newsletterText("settings.subscriberAlerts.title")) {
        NewsletterChoices(title: "settings.subscriberAlerts.delivery", value: alerts["channel"].text,
          options: ["off","notification","email"].map { ($0,newsletterText("settings.subscriberAlerts." + $0)) }) {
            alertChange("channel",$0)
          }
        if alerts["channel"].text != "off" {
          if alerts["channel"].text == "notification" {
            let agents = store.records["alertAgents"]?["agents"].items ?? []
            NewsletterChoices(title: "settings.subscriberAlerts.agent", value: alerts["agentId"].text,
              options: [("",newsletterText("settings.subscriberAlerts.personalAssistant"))] + agents.map { ($0.id,$0.label) }) {
                alertChange("agentId",newsletterNullable($0))
              }
            if alerts["agentUnavailable"].yes { Text(newsletterText("settings.subscriberAlerts.agentUnavailable")) }
          }
          if alerts["channel"].text == "email" && alerts["emailUnavailable"].yes { Text(newsletterText("settings.subscriberAlerts.emailUnavailable")) }
          NewsletterChoices(title: "settings.subscriberAlerts.frequency", value: alerts["cadence"].text,
            options: ["immediate","daily","weekly"].map { ($0,newsletterText("settings.subscriberAlerts." + $0)) }) { alertChange("cadence",$0) }
          Text(newsletterText("settings.subscriberAlerts."
            + (alerts["channel"].text == "email" ? "deliveryWindow" : "notificationWindow"),
            ["timezone": alerts["timezone"].text])).font(.caption)
        }
      }
      Section(newsletterText("settings.followUp.title")) {
        NewsletterChoices(title: "settings.followUp.default", value: settings["followUp"]["defaultAgentId"].text,
          options: [("",newsletterText("settings.followUp.nobody"))] + agents) { save("defaultAgentId",newsletterNullable($0)) }
        ForEach(store.rows("lists"), id: \.id) { list in
          let fallback = store.rows("agents").first { $0.id == settings["followUp"]["defaultAgentId"].text }?.label ?? newsletterText("settings.followUp.nobody")
          Picker(list.label, selection: Binding(get: { settings["followUp"]["byList"][list.id].text }, set: { choice in
            store.change("agentId",newsletterNullable(choice),path:newsletterAPI + "/settings/list-agents/" + list.id,method:"PUT")
          })) {
            Text(newsletterText("settings.followUp.sameAsDefault", ["name":fallback])).tag("")
            ForEach(store.rows("agents"), id: \.id) { Text($0.label).tag($0.id) }
          }
        }
      }
      Section(newsletterText("settings.pictures.title")) {
        Text(settings["picturesFolder"] == .null ? newsletterText("settings.pictures.none") : settings["picturesFolder"]["path"].text)
        NewsletterChoices(title: "settings.pictures.choose", value: space,
          options: [("",newsletterText("settings.pictures.choose"))] + spaces.map { ($0.id,$0.label) }) { space = $0 }
        .task {
          do {

            var rows: [ChatValue] = []
            var seen = Set<String>()
            var query = URLComponents()
            query.path = "/api/v1/knowledge/spaces"
            query.queryItems = [.init(name:"limit",value:"100")]
            while let path = query.string {
              let page = try await store.api.page(path)
              try Task.checkCancellation()
              rows.append(contentsOf:page["data"].items)
              let cursor = page["meta"]["nextCursor"].text
              guard !cursor.isEmpty && seen.insert(cursor).inserted else { break }
              query.queryItems = [.init(name:"limit",value:"100"),.init(name:"cursor",value:cursor)]
            }
            spaces = rows
          } catch { if !Task.isCancelled { store.error = newsletterRefusal(error, newsletterText("home.loadFailed")) } }
        }
        .task(id: space) {
          folders = []
          guard UUID(uuidString: space) != nil else { return }
          do {
            let rows = try await store.api.get("/api/v1/knowledge/spaces/" + space + "/page-summaries").items
            try Task.checkCancellation()
            folders = rows.filter { $0["kind"].text == "folder" }
          } catch { if !Task.isCancelled { store.error = newsletterRefusal(error, newsletterText("home.loadFailed")) } }
        }
        if !space.isEmpty {
          ForEach(folders, id: \.id) { folder in
            Button(folder.label) { save("picturesFolder", ["pageId":folder.id,"spaceId":space]) }
          }
        }
      }
      brandSettings.task { do { catalogue = try ClientsOfflineRenderer.value("catalogue") } catch { store.error = newsletterRefusal(error, newsletterText("native.failed")) } }
      Section(newsletterText("settings.sending.title")) {
        Button(newsletterText("settings.sending.from")) { store.open("/admin/email-addresses") }
        let addresses = store.rows("senders").map { $0["address"].text }
        if store.records["senders"] != nil {
          Text(addresses.isEmpty ? newsletterText("settings.sending.noAddresses") : addresses.joined(separator: " · "))
            .font(.caption)
        }
        NewsletterField(key: "settings.sending.address", initial: settings["postalAddress"].text, limit: 500) { save("postalAddress",$0) }
      }
      NewsletterChallenge(store: store, challenge: settings["challenge"])
    }
  }
  private func alertChange(_ key: String, _ value: Any) {
    let dropUnavailable = alerts["agentUnavailable"].yes && (key == "channel" || alerts["channel"].text != "notification")
    var input: [String: Any] = [
      "agentId": dropUnavailable ? NSNull() : alerts["agentId"].json, "cadence": alerts["cadence"].text,
      "channel": alerts["channel"].text, "timezone": TimeZone.current.identifier
    ]
    input[key] = value
    store.perform { try await store.api.get(newsletterAPI + "/subscriber-alerts","PATCH",input); await store.refresh() }
  }
  @ViewBuilder private var brandSettings: some View {
    Section(newsletterText("designs.brand.title")) {
      NewsletterChoices(title: "designs.brand.trade", value: brand["industry"].text, options: [("",newsletterText("designs.brand.tradeNone"))]
        + catalogue["industries"].items.map { ($0.text,newsletterText("designs.industries." + $0.text)) }) { save("brand",["industry":newsletterNullable($0)]) }
      DisclosureGroup(newsletterText("designs.brand.pages")) {
        let links = brand["socialLinks"].items
        ForEach(links.indices, id: \.self) { index in
          let link = links[index]
          HStack(spacing: NessieSpace.s8) {
            NessieBrandMark(socialNetworkMark(link["network"].text))
            Text(link["network"].text.capitalized)
          }
          NewsletterField(key: "builder.fields.profileUrl", initial: link["url"].text, limit: 2000) { address in
            var rows = links
            rows[index] = link.changing("url",to:.string(address))
            save("brand", ["socialLinks":rows.map(\.json)])
          }
          Button(newsletterText("builder.actions.remove"), role: .destructive) {
            var rows = links; rows.remove(at: index)
            save("brand", ["socialLinks":rows.map(\.json)])
          }
        }
        if links.count < 12 {
          NewsletterChoices(title: "designs.brand.network", value: newNetwork,
            options: catalogue["choices"]["network"].items.map { ($0.text,$0.text.capitalized) }) { newNetwork = $0 }
          TextField(newsletterText("builder.fields.profileUrl"), text: $newAddress)
          Button(newsletterText("designs.brand.addPage")) {
            save("brand", ["socialLinks":links.map(\.json) + [["network":newNetwork,"url":newAddress]]])
          }.disabled(newAddress.isEmpty)
        }
      }
      DisclosureGroup(newsletterText("designs.brand.pictures")) {
        if settings["picturesFolder"] == .null { Text(newsletterText("designs.brand.picturesNoFolder")) }
        else {
          ForEach(catalogue["slots"].items, id: \.self) { slot in
            NewsletterBrandPicture(
              assets: NewsletterPictureChoices(
                api: store.api, folder: settings["picturesFolder"], pictures: store.records["pictures"]?.items ?? [],
                loaded: store.records["pictures"] != nil, refresh: { await store.refresh() }),
              title: newsletterSlotName(slot.text),
              value: brand["ownPictures"][slot.text].text
            ) { value in
              var pictures = brand["ownPictures"].json as? [String:Any] ?? [:]
              pictures[slot.text] = value.isEmpty ? nil : value
              save("brand", ["ownPictures":pictures])
            }
          }
        }
      }
    }
  }
}

private struct NewsletterChallenge: View {
  @ObservedObject var store: NewsletterStore
  let challenge: ChatValue
  @State private var provider = ""
  @State private var siteKey = ""
  @State private var secret = ""
  @State private var removing = false
  var body: some View {
    Section(newsletterText("settings.challenge.title")) {
      NewsletterChoices(title: "settings.challenge.provider", value: provider,
        options: [("",newsletterText("settings.challenge.none"))] + ["turnstile","hcaptcha"].map { ($0,newsletterText("settings.challenge.providers." + $0)) }) {
          provider = $0; secret = ""
        }
      if !provider.isEmpty {
        TextField(newsletterText("settings.challenge.siteKey"), text: $siteKey).autocorrectionDisabled().textInputAutocapitalization(.never)
        SecureField(newsletterText("settings.challenge.secret"), text: $secret)
          .secretOnScreen(!secret.isEmpty)
        if challenge["secretSet"].yes { Text(newsletterText("settings.challenge.secretHeld")).font(.caption) }
      }
      Button(newsletterText("settings.challenge.save")) {
        if provider.isEmpty { removing = true } else {
          var config = ["provider":provider, "siteKey":siteKey]
          if !secret.isEmpty { config["secret"] = secret }
          store.perform {
            try await store.api.get(newsletterAPI + "/settings","PUT",["challenge":config])
            secret = ""
            await store.refresh()
          }
        }
      }.disabled(provider.isEmpty ? challenge == .null : siteKey.isEmpty || (secret.isEmpty && (!challenge["secretSet"].yes || provider != challenge["provider"].text)))
    }.onChange(of: challenge, initial: true) { _, value in provider = value["provider"].text; siteKey = value["siteKey"].text; secret = "" }
    .confirmationDialog(newsletterText("settings.challenge.save"), isPresented: $removing) {
      Button(newsletterText("settings.challenge.none"), role: .destructive) { store.change("challenge", NSNull(),path:newsletterAPI + "/settings", method:"PUT") }
    }
  }
}
