import NessieUI
import SwiftUI

/// What the family sees of this person's calendar (`calendar.teamVisibility`, their own setting).
struct FamilyVisibilityChoice: View {
  let api: ChatAPI
  var changed: () -> Void = {}
  /// Setup words it its own way and says what most families choose until the person has.
  var setup = false

  private static let key = "calendar.teamVisibility"
  private static let choices = ["guests", "everything", "busy", "nothing"]

  @State private var value: String?
  @State private var saving = false
  @State private var failed = false
  @State private var unset = false

  private func word(_ key: String) -> String {
    setup ? familyHouseText("setup.sharing." + key) : familyText("calendar.sharing." + key)
  }

  var body: some View {
    Group {
      if let value {
        NessieSection(word("title")) {
          if setup && unset {
            Text(familyHouseText("setup.sharing.suggested")).nessieText(.footnote, .inkMuted).nessiePageMargin()
          }
          ForEach(Self.choices, id: \.self) { choice in
            NessieChoiceRow(
              word(choice), detail: word(choice + "Help"),
              kind: .single, isSelected: value == choice
            ) { save(choice) }
          }
          if failed { FamilyRefusalLine(text: word("saveFailed")) }
        }
        .disabled(saving)
      } else {
        LoadStandIn()
      }
    }
    .task { await load() }
  }

  /// Unset is the server's default; a stored value this build does not know shows nothing shared.
  @MainActor private func load() async {
    do {
      let rows = try await api.get(
        "/api/v1/workflows/settings/scoped?keys=" + Self.key + "&scope=user", forceNetwork: true)["settings"].items
      let stored = rows.first { $0["key"].text == Self.key }?["value"] ?? .null
      guard !Task.isCancelled, api.isActive else { return }
      unset = stored == .null
      value = stored == .null ? "busy" : Self.choices.contains(stored.text) ? stored.text : "nothing"
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      value = nil
    }
  }

  private func save(_ choice: String) {
    guard !saving, choice != value else { return }
    let before = value
    let wasUnset = unset
    value = choice
    unset = false
    saving = true
    failed = false
    Task { @MainActor in
      defer { saving = false }
      do {
        try await api.get(
          "/api/v1/workflows/settings/scoped/" + Self.key, "PUT",
          ["locked": false, "scope": "user", "value": choice])
        changed()
      } catch {
        guard api.isActive else { return }
        value = before
        unset = wasUnset
        failed = true
      }
    }
  }
}
