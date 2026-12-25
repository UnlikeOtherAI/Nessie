import SwiftUI

struct ClientsComposeIntro: View {
  let action: ChatAction

  var body: some View {
    ThemedList {
      Text(clientsComposeText("setup.intro.lead"))
      point("setup.intro.inbox.title", "setup.intro.inbox.body", symbol: "tray")
      point("setup.intro.agents.title", "setup.intro.agents.body", symbol: "sparkles")
      point("setup.intro.records.title", "setup.intro.records.body", symbol: "person.crop.rectangle")
      Section {
        Button(clientsComposeText("setup.intro.trial")) { action("confirm", "") }
      } footer: {
        Text(clientsComposeText("setup.intro.trialNote"))
      }
    }
    .navigationTitle(clientsComposeText("setup.intro.title"))
    .toolbar {
      ToolbarItem(placement: .cancellationAction) {
        Button(clientsComposeText("setup.intro.back")) { action("back", "") }
      }
    }
    .interactiveDismissDisabled()
  }

  private func point(_ title: String, _ body: String, symbol: String) -> some View {
    Label {
      VStack(alignment: .leading, spacing: 4) {
        Text(clientsComposeText(title)).font(.headline)
        Text(clientsComposeText(body)).foregroundStyle(.secondary)
      }
    } icon: {
      Image(systemName: symbol)
    }
  }
}
