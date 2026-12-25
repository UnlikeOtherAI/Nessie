import NessieUI
import SwiftUI
import UIKit

struct ReachReadEmail: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dynamicTypeSize) private var textSize
  let api: ChatAPI
  let words: String
  @Environment(\.reachDocumentNavigation) private var navigate
  var body: some View {
    if CommsEmailBody.isHTML(words) {
      ClientsInboxEmailBody(identity: "outbox", html: words)
    } else {
      markdown
    }
  }
  @ViewBuilder private var markdown: some View {
    Text(AttributedString(NessieRichMarkdown(words, ink: UIColor(palette.text), size: textSize).rendered))
      .textSelection(.enabled)
      .environment(\.openURL, OpenURLAction { url in
        if url.scheme == "nessie-document", NessieRichMarkdown.link(url.path) == url {
          navigate(url.path); return .handled
        }
        return NessieRichMarkdown.link(url.absoluteString) == nil ? .discarded : ChatMessageLinks.follow(url)
      })
    ReachPictures(api: api, words: .constant(words), editable: false)
  }
}

extension NessieRichTextLabels {
  static var reach: NessieRichTextLabels {
    NessieRichTextLabels(
      command: { command in
        switch command {
        case .heading2: reachText("f.heading", ["level": "2"])
        case .heading3: reachText("f.heading", ["level": "3"])
        default: reachText("f." + command.rawValue)
        }
      },
      linkURL: reachText("f.linkUrl"), save: reachText("t.variant.save"), format: reachText("f.label"),
      attach: reachText("m.insert"))
  }
}

struct ReachRichEditor: View {
  @EnvironmentObject private var palette: ChatPalette
  @Binding var words: String
  let title: String

  var body: some View {
    NessieRichTextEditor(title, text: $words, labels: .reach).nessieAppearance(palette)
  }
}
