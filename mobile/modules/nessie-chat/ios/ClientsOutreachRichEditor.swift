import NessieUI
import SwiftUI
import UIKit

struct ReachReadEmail: View {
  let api: ChatAPI
  let words: String
  @Environment(\.reachDocumentNavigation) private var navigate
  var body: some View {
    Text(AttributedString(NessieRichMarkdown(words).rendered)).textSelection(.enabled)
      .environment(\.openURL, OpenURLAction { url in
        if url.scheme == "nessie-document", NessieRichMarkdown.link(url.path) == url {
          navigate(url.path); return .handled
        }
        return NessieRichMarkdown.link(url.absoluteString) == nil ? .discarded : .systemAction
      })
    ReachPictures(api: api, words: .constant(words), editable: false)
  }
}

struct ReachRichEditor: View {
  @Binding var words: String
  let title: String

  var body: some View {
    NessieRichTextEditor(title, text: $words, labels: .init(
      command: { command in
        switch command {
        case .heading2: reachText("f.heading", ["level": "2"])
        case .heading3: reachText("f.heading", ["level": "3"])
        default: reachText("f." + command.rawValue)
        }
      },
      linkURL: reachText("f.linkUrl"),
      save: reachText("t.variant.save"),
      cancel: reachText("r.actions.cancel")
    ))
  }
}
