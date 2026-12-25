import SwiftUI

/// What a related group read, for the surface to draw.
struct RelatedFound {
  var cards: [ChatValue] = []
  /// The server could not load the list; the surface says so.
  var unavailable = false
  /// Reads the next page; nil when there is none or one is on its way.
  var more: (() -> Void)?
}

/// One group of the web's `RelatedPanel`: what is connected to one thing. The server chooses the cards, their
/// order and their destinations. A group it does not offer, an empty one and a failed read draw nothing.
struct RelatedGroup<Content: View>: View {
  let api: ChatAPI
  let kind: String
  let seed: String
  let link: String
  @ViewBuilder let content: (RelatedFound) -> Content
  @State private var cards: [ChatValue] = []
  @State private var next = ""
  @State private var unavailable = false
  @State private var busy = false

  var body: some View {
    Group {
      if unavailable || !cards.isEmpty {
        content(RelatedFound(
          cards: cards, unavailable: unavailable,
          more: next.isEmpty || busy ? nil : { Task { await load(next) } }))
      } else {
        LoadStandIn()
      }
    }
    .task(id: seed) { await load("") }
  }

  @MainActor private func load(_ cursor: String) async {
    busy = true
    defer { busy = false }
    let path = recordsURL(
      "/api/v1/messaging/related", ["kind": kind, "id": seed, "links": link, "cursor": cursor])
    guard let response = try? await api.get(path), let group = response["groups"].items.first else { return }
    if cursor.isEmpty { unavailable = group["state"].text == "unavailable" }
    guard group["state"].text == "found" else { return }
    cards = cursor.isEmpty ? group["cards"].items : cards + group["cards"].items
    next = group["next"].text
  }
}
