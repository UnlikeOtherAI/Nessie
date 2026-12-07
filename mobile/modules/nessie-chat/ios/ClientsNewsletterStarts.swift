import SwiftUI

struct NewsletterStartSelection {
  var source = ""
  var palette = ""
  var font = 0
  var pictures = "each"

  @MainActor func materialize(brand: ChatValue) throws -> (content: ChatValue, meta: [String:String])? {
    let parts = source.split(separator: "/", maxSplits: 1).map(String.init)
    guard parts.count == 2 else { return nil }
    switch parts[0] {
    case "layout":
      return (try ClientsOfflineRenderer.value("layoutDocument", [parts[1],newsletterWords()]), [:])
    case "preset":
      let ids = ["announcement","event","monthlyDigest","plainLetter","productUpdate"]
      let copy = Dictionary(uniqueKeysWithValues: ids.map { id in
        (id, Dictionary(uniqueKeysWithValues: ["body","button","heading","second"].map { ($0,newsletterText("templates.copy." + id + "." + $0)) }))
      })
      return (try ClientsOfflineRenderer.value("presetDocument", [parts[1],copy,newsletterWords()]), [:])
    case "design":
      let choice: [String:Any] = ["fonts":font, "palette":palette, "pictures":pictures]
      let result = try ClientsOfflineRenderer.value("design", [parts[1],choice,brand.newsletterJSON,newsletterText("native.languageCode")])
      return (result["document"], ["subject":result["subject"].text, "previewText":result["previewText"].text])
    default: return nil
    }
  }
}

struct NewsletterStartPicker: View {
  @ObservedObject var store: NewsletterStore
  @Binding var selection: NewsletterStartSelection
  let templates: [ChatValue]
  let campaigns: [ChatValue]
  let brand: ChatValue
  let remove: (ChatValue) -> Void
  @State private var catalogue: ChatValue = .null
  @State private var designs: [ChatValue] = []
  var body: some View {
    Picker(newsletterText("new.startFrom"), selection: $selection.source) {
      Text(newsletterText("new.blank")).tag("")
      Section(newsletterText("new.tabs.layouts")) {
        ForEach(catalogue["layouts"].items, id: \.self) { Text(newsletterText("layouts.names." + $0.text)).tag("layout/" + $0.text) }
        ForEach(catalogue["presets"].items, id: \.self) { Text(newsletterText("templates.names." + $0.text)).tag("preset/" + $0.text) }
      }
      Section(newsletterText("new.tabs.designs")) {
        ForEach(designs, id: \.id) { Text($0.label).tag("design/" + $0.id) }
      }
      Section(newsletterText("new.yourTemplates")) {
        ForEach(templates, id: \.id) { Text($0.label).tag("t/" + $0.id) }
      }
      Section(newsletterText("new.pastCampaign")) {
        ForEach(campaigns.filter { $0["hasContent"].yes }, id: \.id) { Text($0.label).tag("c/" + $0.id) }
      }
    }
    .onChange(of: selection.source) { _, id in
      let design = designs.first { "design/" + $0.id == id }
      selection.palette = design?["palettes"].items.first?.text ?? ""
      selection.font = 0
      selection.pictures = brand["industry"].text.isEmpty ? "each" : brand["industry"].text
    }
    .task {
      do {
        catalogue = try ClientsOfflineRenderer.value("catalogue")
        designs = try ClientsOfflineRenderer.value("designList", [newsletterText("native.languageCode")]).items
      } catch { store.error = error.localizedDescription }
    }
    if let design = designs.first(where: { "design/" + $0.id == selection.source }) {
      Text(design["summary"].text)
      Picker(newsletterText("designs.colours"), selection: $selection.palette) {
        ForEach(Array(design["palettes"].items.enumerated()), id: \.offset) { index, palette in
          Text(newsletterText("designs.colourScheme", ["number":String(index + 1)])).tag(palette.text)
        }
      }
      Picker(newsletterText("designs.fonts"), selection: $selection.font) {
        ForEach(Array(design["fonts"].items.enumerated()), id: \.offset) { index, pair in Text(pair.text).tag(index) }
      }
      Picker(newsletterText("designs.pictures"), selection: $selection.pictures) {
        Text(newsletterText("designs.picturesEach")).tag("each")
        if case .object(let own) = brand["ownPictures"], !own.isEmpty { Text(newsletterText("designs.picturesOwn")).tag("own") }
        ForEach(catalogue["industries"].items, id: \.self) { Text(newsletterText("designs.industries." + $0.text)).tag($0.text) }
      }
    }
    if let template = templates.first(where: { "t/" + $0.id == selection.source }) {
      Button(newsletterText("template.deleteNamed", ["name":template.label]), role: .destructive) { remove(template) }
    }
  }
}


struct NewsletterExistingStart: View {
  @ObservedObject var store: NewsletterStore
  let apply: (ChatValue, [String:String]) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var selection = NewsletterStartSelection()
  @State private var templates: [ChatValue] = []
  @State private var campaigns: [ChatValue] = []
  @State private var error = ""
  @State private var deleting: ChatValue?
  @State private var pending = false
  var body: some View {
    NavigationStack {
      Form {
        NewsletterStartPicker(store: store, selection: $selection, templates: templates, campaigns: campaigns,
          brand: store.records["settings"]?["brand"] ?? .null) { deleting = $0 }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        Button(newsletterText("startEmail.open")) {
          pending = true
          Task {
            defer { pending = false }
            do {
              if let draft = try selection.materialize(brand: store.records["settings"]?["brand"] ?? .null) {
                apply(draft.content, draft.meta)
              } else if let template = templates.first(where: { "t/" + $0.id == selection.source }) {
                apply(template["content"], [:])
              } else if let campaign = campaigns.first(where: { "c/" + $0.id == selection.source }) {
                let row = try await store.api.get(newsletterAPI + "/campaigns/" + campaign.id)
                apply(row["content"], [:])
              } else { dismiss() }
            } catch { self.error = error.localizedDescription }
          }
        }
      }.disabled(pending)
      .interactiveDismissDisabled(pending)
      .navigationTitle(newsletterText("startEmail.title"))
      .toolbar { Button(newsletterText("actions.cancel")) { dismiss() }.disabled(pending) }
      .task {
        do {
          templates = try await store.api.get(newsletterAPI + "/templates")["templates"].items
          campaigns = try await store.api.get(newsletterAPI + "/campaigns")["campaigns"].items
        } catch { self.error = error.localizedDescription }
      }
      .confirmationDialog(newsletterText("template.deleteTitle", ["name":deleting?.label ?? ""]),
        isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
        titleVisibility: .visible, presenting: deleting) { item in
        Button(newsletterText("actions.delete"), role: .destructive) {
          pending = true
          Task {
            defer { pending = false }
            do {
              try await store.api.get(newsletterAPI + "/templates/" + item.id, "DELETE", ["delete":true])
              templates.removeAll { $0.id == item.id }
              selection = NewsletterStartSelection()
            } catch { self.error = error.localizedDescription }
          }
        }
      } message: { _ in Text(newsletterText("template.deleteBody")) }
    }
  }
}
