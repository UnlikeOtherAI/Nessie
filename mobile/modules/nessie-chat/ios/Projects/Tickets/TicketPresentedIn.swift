import NessieUI
import SwiftUI

/// The messages that presented this ticket (web `RelatedPanel` `ticket.presented_in`).
struct TicketPresentedIn: View {
  let store: TicketStore

  var body: some View {
    RelatedGroup(api: store.api, kind: "ticket", seed: store.taskID ?? "", link: "ticket.presented_in") { found in
      NessieSection(ticketsText("groups.ticket.presented_in")) {
        if found.unavailable { NessieListRow(ticketsText("relatedUnavailable")) }
        ForEach(found.cards, id: \.self) { card in
          let destination = card["destination"].text
          NessieListRow(
            card["title"].text, subtitle: card["context"].text.isEmpty ? nil : card["context"].text,
            leading: .icon(.message), accessory: destination.isEmpty ? .none : .chevron,
            action: destination.isEmpty ? nil : { store.onOpenRoute?(destination) })
        }
        if let more = found.more {
          NessieListRow(ticketsText("more.ticket.presented_in"), action: more)
        }
      }
    }
  }
}
