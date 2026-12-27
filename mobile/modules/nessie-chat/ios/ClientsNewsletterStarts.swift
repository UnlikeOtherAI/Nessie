import NessieUI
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
        (id, Dictionary(uniqueKeysWithValues: ["body", "button", "heading", "second"].map {
          ($0, newsletterText("templates.copy." + id + "." + $0))
        }))
      })
      return (try ClientsOfflineRenderer.value("presetDocument", [parts[1],copy,newsletterWords()]), [:])
    case "design":
      let choice: [String:Any] = ["fonts":font, "palette":palette, "pictures":pictures]
      let result = try ClientsOfflineRenderer.value(
        "design", [parts[1], choice, newsletterBrandInput(brand), newsletterText("native.languageCode")])
      return (result["document"], ["subject":result["subject"].text, "previewText":result["previewText"].text])
    default: return nil
    }
  }
}

/// What an email starts from, each drawn as itself: the arrangements with Blank among them, a design somebody chose
/// in the store, the team's saved templates and the campaigns it has written.
struct NewsletterStartPicker: View {
  @ObservedObject var store: NewsletterStore
  @Binding var selection: NewsletterStartSelection
  let templates: [ChatValue]
  let campaigns: [ChatValue]
  let brand: ChatValue
  let remove: (ChatValue) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var catalogue: ChatValue = .null
  @State private var designs: [ChatValue] = []
  @State private var browsing = false
  var body: some View {
    let chosen = designs.first { "design/" + $0.id == selection.source }
    let written = campaigns.filter { $0["hasContent"].yes }
    VStack(alignment: .leading) {
      Text(newsletterText("new.startFrom"))
      Text(newsletterText("new.tabs.layouts")).font(.caption).foregroundStyle(.secondary)
      NewsletterStartRow {
        tile("", newsletterText("new.blank")) { try blank() }
        ForEach(catalogue["layouts"].items, id: \.self) { layout in
          own("layout/" + layout.text, newsletterText("layouts.names." + layout.text))
        }
        ForEach(catalogue["presets"].items, id: \.self) { preset in
          own("preset/" + preset.text, newsletterText("templates.names." + preset.text))
        }
      }
    }
    .task {
      do {
        catalogue = try ClientsOfflineRenderer.value("catalogue")
        designs = try ClientsOfflineRenderer.value("designList", [newsletterText("native.languageCode")]).items
      } catch { store.error = newsletterRefusal(error, newsletterText("designs.failed")) }
    }
    if let chosen {
      HStack(alignment: .top) {
        NewsletterThumbnail(store: store, name: newsletterDesignName(selection, brand)) {
          (try newsletterDesignDocument(selection, brand), .null)
        }
        VStack(alignment: .leading) {
          Text(chosen["name"].text)
          Text(chosen["summary"].text).font(.caption).foregroundStyle(.secondary)
          let words = newsletterSchemeWords(design: chosen.id, palette: selection.palette, brand: brand)
          if !words.isEmpty {
            Text(newsletterText("designs.colours") + ": " + words).font(.caption).foregroundStyle(.secondary)
          }
        }
      }
    }
    Button(chosen == nil ? newsletterText("designs.browse", ["count":String(designs.count)])
      : newsletterText("designs.browseAgain")) { browsing = true }
      .disabled(designs.isEmpty)
      .sheet(isPresented: $browsing) {
        NewsletterDesignStore(store: store, brand: brand, selection: $selection) {
          dismiss()
          store.open("/comms/newsletter?tab=settings")
        }
      }
    if !templates.isEmpty {
      VStack(alignment: .leading) {
        Text(newsletterText("new.yourTemplates")).font(.caption).foregroundStyle(.secondary)
        NewsletterStartRow {
          ForEach(templates, id: \.id) { template in
            tile("t/" + template.id, template.label, version: String(template["content"].hashValue)) {
              (template["content"], .null)
            }
          }
        }
      }
    }
    if let template = templates.first(where: { "t/" + $0.id == selection.source }) {
      Button(newsletterText("template.deleteNamed", ["name":template.label]), role: .destructive) { remove(template) }
    }
    if !written.isEmpty {
      VStack(alignment: .leading) {
        Text(newsletterText("new.pastCampaign")).font(.caption).foregroundStyle(.secondary)
        NewsletterStartRow {
          ForEach(written, id: \.id) { campaign in
            tile("c/" + campaign.id, campaign.label, version: campaign["updatedAt"].text) {
              let row = try await store.api.get(newsletterAPI + "/campaigns/" + campaign.id)
              return (row["content"], row["sendContext"])
            }
          }
        }
      }
    }
  }

  /// One of Nessie's own, made when it is drawn.
  private func own(_ source: String, _ name: String) -> some View {
    tile(source, name) {
      guard let draft = try NewsletterStartSelection(source: source).materialize(brand: brand) else {
        throw ChatFailure(message: newsletterText("native.failed"))
      }
      return (draft.content, .null)
    }
  }

  /// An email with nothing in it, in the style every new one has.
  private func blank() throws -> (document: ChatValue, sent: ChatValue) {
    let first = try ClientsOfflineRenderer.value("catalogue")["layouts"].items.first?.text ?? ""
    let layout = try ClientsOfflineRenderer.value("layoutDocument", [first, newsletterWords()])
    return (layout.changing("content", to: .array([])), .null)
  }

  private func tile(
    _ source: String, _ name: String, version: String = "",
    email: @escaping @MainActor () async throws -> (document: ChatValue, sent: ChatValue)
  ) -> some View {
    NewsletterStartTile(name: name, isChosen: selection.source == source, select: {
      if selection.source != source { selection = NewsletterStartSelection(source: source) }
    }, picture: {
      NewsletterThumbnail(store: store, name: source + "|" + version, email: email)
    })
  }
}

/// A row of starting points, crossed sideways and drawn as it comes into view.
private struct NewsletterStartRow<Tiles: View>: View {
  @ViewBuilder let tiles: Tiles
  var body: some View {
    ScrollView(.horizontal, showsIndicators: false) {
      LazyHStack(alignment: .top, spacing: NessieSpace.s12) { tiles }.padding(.vertical, NessieSpace.s4)
    }
  }
}

/// One starting point: its drawing and its name, a radio button to a screen reader.
private struct NewsletterStartTile<Picture: View>: View {
  let name: String
  let isChosen: Bool
  let select: () -> Void
  @ViewBuilder let picture: Picture
  @EnvironmentObject private var palette: ChatPalette
  var body: some View {
    Button(action: select) {
      VStack(spacing: NessieSpace.s8) {
        picture
        Text(name).font(.subheadline).lineLimit(2, reservesSpace: true).multilineTextAlignment(.center)
      }
      .frame(width: NewsletterThumbnail.size.width)
      .padding(NessieSpace.s8)
      .background(isChosen ? palette.contentSelection : .clear, in: RoundedRectangle(cornerRadius: NessieRadius.lg))
      .overlay {
        RoundedRectangle(cornerRadius: NessieRadius.lg)
          .strokeBorder(isChosen ? palette.contentAccent : palette.divider, lineWidth: isChosen ? 2 : 1)
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.plain)
    .accessibilityLabel(name)
    .accessibilityAddTraits(isChosen ? .isSelected : [])
  }
}

/// A design in the look chosen for it, and a name that changes whenever that look does.
@MainActor func newsletterDesignDocument(_ choice: NewsletterStartSelection, _ brand: ChatValue) throws -> ChatValue {
  guard let draft = try choice.materialize(brand: brand) else {
    throw ChatFailure(message: newsletterText("native.failed"))
  }
  return draft.content
}

func newsletterDesignName(_ choice: NewsletterStartSelection, _ brand: ChatValue) -> String {
  [choice.source, choice.palette, String(choice.font), choice.pictures, String(brand.hashValue)].joined(separator: "|")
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
      ThemedForm {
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
            } catch { self.error = newsletterRefusal(error, newsletterText("native.failed")) }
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
        } catch { self.error = newsletterRefusal(error, newsletterText("home.loadFailed")) }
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
            } catch { self.error = newsletterRefusal(error) }
          }
        }
      } message: { _ in Text(newsletterText("template.deleteBody")) }
    }
  }
}
