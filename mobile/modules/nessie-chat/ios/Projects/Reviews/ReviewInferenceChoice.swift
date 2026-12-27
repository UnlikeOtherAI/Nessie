import NessieUI
import OSLog
import SwiftUI

/// Where a review's AI runs. It names the place and never a model: which models read the code is DeepTest's
/// to choose. A place that is not available yet stays on the list, locked.
struct ReviewInferenceChoice: View {
  let api: ChatAPI
  @Binding var chosen: String

  private struct Place: Identifiable {
    let id: String
    let available: Bool
  }

  /// What is offered while DeepTest has not said: the same as when it offers no choice.
  @State private var places = [Place(id: "external", available: true), Place(id: "nessie", available: false)]

  var body: some View {
    NessieSection(deepText("inference.label")) {
      ForEach(places) { place in
        let text = deepText("inference." + place.id + ".text")
        NessieChoiceRow(
          deepText("inference." + place.id + ".label"), detail: place.available ? text : nil,
          isSelected: chosen == place.id,
          lockedReason: place.available ? nil : deepText("inference.later", ["what": text])
        ) { chosen = place.id }
      }
    }
    .task { await read() }
  }

  @MainActor private func read() async {
    do {
      let answered = try await api.get(deepTestRoot + "/inference")["options"].items
        .map { Place(id: $0["id"].text, available: $0["available"].yes) }
      guard !answered.isEmpty else { return }
      places = answered
      let stands = answered.contains { $0.id == chosen && $0.available }
      if !stands, let first = answered.first(where: \.available) { chosen = first.id }
    } catch {
      ProjectWriter.log.notice("The places AI runs were not read: \(error.localizedDescription, privacy: .public)")
    }
  }
}
