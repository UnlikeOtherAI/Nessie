import NessieUI
import SwiftUI

/// One picture of a grid, read when its tile comes into view: a team's file or one of Nessie's.
struct NewsletterPictureThumbnail: View {
  let name: String
  let isSelected: Bool
  let load: () async -> UIImage?
  let pick: () -> Void
  @State private var picture: NessiePictureState = .loading

  var body: some View {
    NessiePictureTile(name, picture: picture, isSelected: isSelected, action: pick)
      .task {
        guard let image = await load() else { picture = .failed; return }
        picture = .ready(Image(uiImage: image))
      }
  }
}

/// Choose a picture, as the web's `PicturePicker` does: one of the team's own, or one of Nessie's by trade.
struct NewsletterPictureChooser: View {
  let assets: NewsletterPictureChoices
  let catalogue: ChatValue
  let pictureID: String
  let stockID: String
  /// A trade-and-place value when `isStock`, else the team file's id.
  let pick: (_ id: String, _ isStock: Bool) -> Void
  @State private var source = ""
  @State private var industry = ""

  private var shownSource: String {
    source.isEmpty ? (!stockID.isEmpty && pictureID.isEmpty ? "stock" : "team") : source
  }
  private var shownIndustry: String {
    if !industry.isEmpty { return industry }
    let chosen = stockID.split(separator: "/").first.map(String.init) ?? ""
    return chosen.isEmpty ? catalogue["industries"].items.first?.text ?? "" : chosen
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NewsletterChoices(title: "builder.pictures.source", value: shownSource, options: [
        ("team", newsletterText("builder.pictures.team")), ("stock", newsletterText("builder.pictures.stock"))
      ]) { source = $0 }
      if shownSource == "team" {
        NewsletterTeamPictures(assets: assets, selected: pictureID) { pick($0, false) }
      } else {
        stock
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var stock: some View {
    NewsletterChoices(title: "designs.brand.trade", value: shownIndustry, options: catalogue["industries"].items.map {
      ($0.text, newsletterText("builder.pictures.industries." + $0.text))
    }) { industry = $0 }
    NessiePictureGrid {
      ForEach(catalogue["slots"].items.map(\.text), id: \.self) { slot in
        let id = shownIndustry + "/" + slot
        NewsletterPictureThumbnail(
          name: newsletterText("builder.pictures.slots." + slot), isSelected: id == stockID,
          load: { await NewsletterPictures.tile(stock: id, api: assets.api) }, pick: { pick(id, true) })
        .id(id)
      }
    }
  }
}

/// The team's own pictures, from its folder in Documents, with Upload, which puts the file in that folder.
struct NewsletterTeamPictures: View {
  let assets: NewsletterPictureChoices
  let selected: String
  let pick: (String) -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if assets.folder == .null {
        Text(newsletterText("builder.pictures.noFolder")).nessieText(.footnote, .inkMuted)
      } else {
        Text(newsletterText("builder.pictures.folderLine", ["path": assets.folder["path"].text]))
          .nessieText(.footnote, .inkMuted)
        NewsletterPictureUpload(assets: assets, added: pick)
        if assets.loaded && assets.pictures.isEmpty {
          Text(newsletterText("builder.pictures.empty")).nessieText(.body, .inkMuted)
        }
        NessiePictureGrid {
          ForEach(assets.pictures, id: \.id) { page in
            NewsletterPictureThumbnail(
              name: page.label, isSelected: page.id == selected,
              load: { await NewsletterPictures.tile(page: page, api: assets.api) }, pick: { pick(page.id) })
          }
        }
      }
    }
  }
}

/// One of the brand's pictures: the team's own by definition, so only its folder is offered.
struct NewsletterBrandPicture: View {
  let assets: NewsletterPictureChoices
  let title: String
  let value: String
  let select: (String) -> Void
  @State private var choosing = false

  var body: some View {
    Button { choosing = true } label: {
      LabeledContent(title, value: value.isEmpty
        ? newsletterText("designs.brand.clearPicture") : assets.pictures.first { $0.id == value }?.label ?? "")
    }
    .nessieSheet(title, isPresented: $choosing, size: .large) {
      VStack(spacing: NessieSpace.s12) {
        if !value.isEmpty {
          NessieButton(newsletterText("designs.brand.clearPicture"), variant: .secondary) { pick("") }
        }
        NewsletterTeamPictures(assets: assets, selected: value, pick: pick)
      }
      .nessiePageMargin()
    }
  }

  private func pick(_ id: String) {
    select(id)
    choosing = false
  }
}
