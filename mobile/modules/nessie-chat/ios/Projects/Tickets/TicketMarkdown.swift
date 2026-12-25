import NessieUI
import SwiftUI

/// Stored Markdown as the web shows it: emphasis, links, code and blocks, through the library's
/// renderer, with its attached pictures in their places.
struct TicketMarkdown: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.dynamicTypeSize) private var textSize
  let api: ChatAPI
  let markdown: String

  var body: some View {
    InlinePictures(api: api, markdown: markdown) { words in
      let text = NessieRichMarkdown(words, ink: UIColor(palette.ink), size: textSize)
      NessieRichText(attributed: AttributedString(text.rendered))
        .nessieText(.body, .ink)
    }
  }
}
