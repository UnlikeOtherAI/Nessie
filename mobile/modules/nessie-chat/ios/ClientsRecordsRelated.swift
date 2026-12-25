import SwiftUI

/// The record's tickets, the web's `crm_record.tickets` related group. The server chooses the cards and their
/// destinations; an empty or unoffered group draws nothing.
struct RecordsTickets: View {
  let api: ChatAPI
  let provider: String
  let object: String
  let recordID: String
  let navigate: (String) -> Void

  private var seed: String { [provider, object, recordID].map(recordsSegment).joined(separator: "/") }
  private func stateLabel(_ state: String) -> String {
    let key = "task.status." + state
    let label = localizedText(key, table: "Projects")
    return label == key ? state.replacingOccurrences(of: "_", with: " ") : label
  }

  var body: some View {
    RelatedGroup(api: api, kind: "crm_record", seed: seed, link: "crm_record.tickets") { found in
      if found.unavailable {
        Text(recordsText("related.unavailable")).font(.caption).foregroundStyle(.secondary)
      } else {
        Section(recordsText("related.tickets")) {
          ForEach(found.cards, id: \.self) { card in
            Button {
              let destination = card["destination"].text
              if !destination.isEmpty { navigate(destination) }
            } label: {
              VStack(alignment: .leading) {
                Text(card["title"].text)
                let line = [card["state"].text.isEmpty ? "" : stateLabel(card["state"].text), card["context"].text]
                  .filter { !$0.isEmpty }.joined(separator: " · ")
                if !line.isEmpty { Text(line).font(.caption).foregroundStyle(.secondary) }
              }
            }
          }
          if let more = found.more { Button(recordsText("related.more"), action: more) }
        }
      }
    }
  }
}

/// The watch button says whether the record is watched and whether the watch needs attention.
struct RecordsWatchButton: View {
  let api: ChatAPI
  let path: String
  let showing: Bool
  let action: () -> Void
  @State private var watch: ChatValue = .null
  private var key: String {
    guard watch["enabled"].yes else { return "watch.open" }
    return ["ok", ""].contains(watch["health"].text) ? "watch.watching" : "watch.needsAttention"
  }
  var body: some View {
    Button(recordsText(key), action: action)
      .task(id: showing) {
        if !showing, let response = try? await api.get(path) { watch = response["watch"] }
      }
  }
}
