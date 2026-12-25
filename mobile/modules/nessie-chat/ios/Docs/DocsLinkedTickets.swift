import NessieUI
import SwiftUI

/// The tickets that link to a document, the web's `document.tickets` related group (`RelatedPanel`), under the
/// pages that link to it. The server chooses the cards and where each opens; an empty or unoffered group draws
/// nothing, and a document opened read-only from its publication has none, as on the web.
struct DocsLinkedTickets: View {
  let api: ChatAPI
  let page: DocsPage
  let open: (DocsDestination) -> Void

  var body: some View {
    if !page.publishedReadOnly {
      RelatedGroup(api: api, kind: "document", seed: page.id, link: "document.tickets") { found in
        if found.unavailable {
          NessieSection {
            NessieListRow(docsText("related.unavailable"), leading: .icon(.squareCheck, tone: .warning))
          }
        } else {
          NessieSection(docsText("related.tickets")) {
            ForEach(found.cards, id: \.self) { card in
              let destination = card["destination"].text
              let state = card["state"].text
              let line = [state.isEmpty ? "" : projectsStatusLabel(state), card["context"].text]
                .filter { !$0.isEmpty }.joined(separator: " · ")
              NessieListRow(
                card["title"].text, subtitle: line.isEmpty ? nil : line, leading: .icon(.squareCheck),
                accessory: destination.isEmpty ? .none : .chevron,
                action: destination.isEmpty ? nil : { open(.address(destination)) })
            }
            if let more = found.more { NessieListRow(docsText("related.more"), action: more) }
          }
        }
      }
    }
  }
}
