import NessieUI
import SwiftUI

/// What an external agent's empty conversation says: who it is and a few things to ask, each
/// sent as it stands. All of it comes from the product's manifest, so a new agent needs no code.
struct ChatExternalAgentIntro: View {
  let api: ChatAPI
  let channel: ChatValue
  let ask: (String) -> Void
  @State private var name = ""
  @State private var about = ""
  @State private var starters: [String] = []

  var body: some View {
    NessieEmptyState(name.isEmpty ? channel["label"].text : name, message: about.isEmpty ? nil : about) {
      if !starters.isEmpty {
        NessieSectionHeader(L("Try asking"))
        ForEach(starters, id: \.self) { starter in
          NessieListRow(starter, accessory: .chevron) { ask(starter) }
        }
      }
    }
    .task(id: channel.id) { await load() }
  }

  /// A failed read leaves the agent's name alone, as the web does.
  @MainActor private func load() async {
    let label = channel["label"].text
    guard let products = try? await api.get("/api/v1/integrations/products"),
      let product = products.items.first(where: { $0["name"].text == label }),
      let manifest = try? await api.get("/api/v1/integrations/products/" + product["slug"].text + "/manifest")
    else { return }
    let chat = manifest["surfaces"].items.first { $0["type"].text == "chat_assistant" } ?? .null
    name = chat["label"].text.isEmpty ? product["name"].text : chat["label"].text
    about = chat["description"].text.isEmpty ? product["summary"].text : chat["description"].text
    starters = manifest["conversationStarters"].items.map(\.text).filter { !$0.isEmpty }
  }
}
