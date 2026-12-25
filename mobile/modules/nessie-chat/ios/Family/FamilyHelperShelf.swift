import NessieUI
import SwiftUI

/// Add a helper: the ones Nessie provides that this family has not added yet, from the same shelf
/// and hire the work Agent Store uses (`/api/v1/agents/recruits`).
struct FamilyHelperShelf: View {
  let screen: FamilyScreen
  let recruits: [ChatValue]
  /// Said once a helper was added.
  let added: (String) -> Void

  private struct Offer: Identifiable {
    let key: String
    let recruit: ChatValue
    var id: String { key }
    var name: String { familyHomeText("shell.helpers." + key) }
    var access: [ChatValue] { recruit["access"].items }
  }

  @State private var adding: String?
  @State private var confirming: Offer?
  @State private var error: String?

  private var api: ChatAPI { screen.api }

  private var shelf: [Offer] {
    recruits.compactMap { recruit in
      let key = recruit["key"].text
      guard FamilyHelper.keys.contains(key), recruit["hiredAgentId"].text.isEmpty,
        !recruit["hireAccessRequired"].yes
      else { return nil }
      return Offer(key: key, recruit: recruit)
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let error { FamilyRefusalLine(text: error) }
      if shelf.isEmpty {
        NessieEmptyState(familyHomeText("helpers.store.allAdded"), icon: .bot)
      } else {
        FamilyCardGrid { ForEach(shelf) { card($0) } }
      }
    }
    .sheet(item: $confirming) { confirm($0) }
  }

  private func card(_ offer: Offer) -> some View {
    NessieSection(footer: audience(offer.recruit)) {
      NessieListRow(
        offer.name, subtitle: familyHomeText("helpers.helper." + offer.key + ".job"),
        leading: .avatar(NessieAvatar(name: offer.name, image: FamilyArt.helper(offer.key), icon: .bot, size: .xl)))
      Text(familyHomeText("helpers.helper." + offer.key + ".about")).nessieText(.label, .ink).nessiePageMargin()
      if !offer.recruit["available"].yes {
        NessieNotice(familyHomeText("helpers.store.notReady"), tone: .info).nessiePageMargin()
      } else if offer.recruit["canHire"].yes {
        NessieButton(
          familyHomeText(adding == offer.key ? "helpers.store.adding" : "helpers.store.add"), variant: .primary,
          fullWidth: true, isLoading: adding == offer.key
        ) {
          if offer.access.isEmpty { add(offer) } else { confirming = offer }
        }
        .disabled(adding != nil)
        .accessibilityLabel(familyHomeText("helpers.store.addNamed", ["name": offer.name]))
        .nessiePageMargin()
      }
    }
  }

  /// Who a helper is meant for: the age when it names one.
  private func audience(_ recruit: ChatValue) -> String {
    if let age = recruit["minimumAge"].familyNumber {
      return familyHomeText("helpers.store.fromAge", ["age": String(Int(age))])
    }
    switch recruit["offeredTo"].text {
    case "adults": return familyHomeText("helpers.store.forAdults")
    case "supervised": return familyHomeText("helpers.store.forChildren")
    default: return familyHomeText("helpers.store.forEveryone")
    }
  }

  /// What the helper will be able to do, before the press that allows it.
  private func confirm(_ offer: Offer) -> some View {
    NessieScreen(surface: .grouped) {
      Text(familyHomeText("helpers.access.title", ["name": offer.name])).nessieText(.title, .ink).nessiePageMargin()
      NessieSection(familyHomeText("helpers.access.willBeAble", ["name": offer.name])) {
        ForEach(offer.access, id: \.familyOffer) { item in
          let canGrant = item["canGrant"].yes
          NessieListRow(
            familyHelperAccessLabel(item["access"].text),
            subtitle: !canGrant
              ? familyHomeText("helpers.access.parentLater")
              : Self.startsAllowed(item) ? nil : familyHomeText("helpers.access.offToStart"),
            titleLines: 3)
        }
      }
      if offer.access.contains(where: { !$0["canGrant"].yes }) {
        Text(familyHomeText("helpers.access.addWithoutRest", ["name": offer.name]))
          .nessieText(.footnote, .inkMuted)
          .nessiePageMargin()
      }
      NessieButton(
        familyHomeText("helpers.access.confirm", ["name": offer.name]), variant: .primary, fullWidth: true,
        isLoading: adding == offer.key
      ) { add(offer) }
      .nessiePageMargin()
      NessieButton(familyHomeText("helpers.access.cancel"), variant: .plain, fullWidth: true) { confirming = nil }
        .nessiePageMargin()
    }
  }

  /// Everything the person may allow, except using the web, which a parent switches on later.
  private static func startsAllowed(_ offer: ChatValue) -> Bool {
    offer["canGrant"].yes && offer["access"].text != "browser"
  }

  private func add(_ offer: Offer) {
    guard adding == nil else { return }
    adding = offer.key
    error = nil
    // What the list showed as allowed from the start, and nothing else.
    let access = offer.access.filter(Self.startsAllowed).map { $0["access"].text }
    Task { @MainActor in
      defer {
        adding = nil
        confirming = nil
      }
      do {
        let body: [String: Any] = access.isEmpty ? [:] : ["access": access]
        let result = try await api.get(
          "/api/v1/agents/recruits/" + ClientsLink.segment(offer.key) + "/hire", "POST", body)
        guard api.isActive else { return }
        let name = result["name"].text
        added(familyHomeText("helpers.store.added", ["name": name.isEmpty ? offer.name : name]))
      } catch {
        guard api.isActive else { return }
        let taken = (error as? ChatFailure)?.code == "RECRUIT_NAME_TAKEN"
        self.error = familyHomeText(
          taken ? "helpers.store.nameTaken" : "helpers.store.addFailed", ["name": offer.name])
      }
    }
  }
}

private extension ChatValue {
  var familyOffer: String { self["access"].text }
}
