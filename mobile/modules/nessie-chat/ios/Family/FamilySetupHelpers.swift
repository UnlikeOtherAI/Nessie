import NessieUI
import SwiftUI

/// The first helpers, for the parent who made the family. The apps keep no answers from the
/// family website, so the three that help with running a home are suggested.
struct FamilySetupHelpers: View {
  let api: ChatAPI

  private static let suggested = ["basil", "tick", "clip"]

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var attempt = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(familyHouseText("setup.helpers.ledeNoAnswers")).nessieText(.body, .inkMuted).nessiePageMargin()
      NessieLoadState(phase, skeleton: .list, retry: { attempt += 1 }, content: { recruits in
        let offers = Self.suggested.compactMap { key in
          recruits.first { $0["key"].text == key && !$0["hireAccessRequired"].yes }
        }
        if offers.isEmpty {
          NessieNotice(familyHouseText("setup.helpers.none")).nessiePageMargin()
        } else {
          FamilyCardGrid {
            ForEach(offers, id: \.familyRecruitKey) { offer in
              FamilySetupHelper(api: api, recruit: offer) { attempt += 1 }
            }
          }
        }
      })
      Text(familyHouseText("setup.helpers.more")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
    .task(id: attempt) { await load() }
  }

  @MainActor private func load() async {
    do {
      let recruits = try await api.get("/api/v1/agents/recruits", forceNetwork: true)["recruits"].items
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(recruits)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, !DocsAPI.withdrawn(error) { return }
      phase = .failed(familyHouseText("setup.helpers.loadFailed"))
    }
  }
}

private extension ChatValue {
  var familyRecruitKey: String { self["key"].text }
}

/// One suggested helper, what it will be able to do, and Add. Using the web starts switched off.
private struct FamilySetupHelper: View {
  let api: ChatAPI
  let recruit: ChatValue
  let added: () -> Void

  /// What the parent has switched, over what each switch starts as.
  @State private var chosen: [String: Bool] = [:]
  @State private var adding = false
  @State private var problem: String?

  private var key: String { recruit["key"].text }
  private var name: String { familyHomeText("shell.helpers." + key) }
  private var access: [ChatValue] { recruit["access"].items }
  private var hired: Bool { !recruit["hiredAgentId"].text.isEmpty }

  private func allowed(_ offer: ChatValue) -> Bool {
    offer["canGrant"].yes && chosen[offer["access"].text] ?? (offer["access"].text != "browser")
  }

  var body: some View {
    NessieSection(footer: audience) {
      NessieListRow(
        name, subtitle: familyHomeText("helpers.helper." + key + ".job"),
        leading: .avatar(NessieAvatar(name: name, image: FamilyArt.helper(key), icon: .bot, size: .xl)))
      Text(familyHomeText("helpers.helper." + key + ".about")).nessieText(.label, .ink).nessiePageMargin()
      // Once added, the switches are the helper's own, and each saves as it is pressed.
      if hired {
        FamilyHelperAccess(api: api, agentID: recruit["hiredAgentId"].text, name: name)
      } else if !access.isEmpty {
        switches
      }
      if let problem { FamilyRefusalLine(text: problem) }
      if hired {
        NessieNotice(familyHouseText("setup.helpers.added", ["name": name]), tone: .success)
          .nessiePageMargin()
      } else if !recruit["available"].yes {
        NessieNotice(familyHouseText("setup.helpers.notReady")).nessiePageMargin()
      } else if recruit["canHire"].yes {
        NessieButton(
          familyHouseText(adding ? "setup.helpers.adding" : "setup.helpers.add"), variant: .primary,
          fullWidth: true, isLoading: adding
        ) { add() }
        .disabled(adding)
        .accessibilityLabel(familyHouseText("setup.helpers.addNamed", ["name": name]))
        .nessiePageMargin()
      }
    }
  }

  private var audience: String {
    if let age = recruit["minimumAge"].familyNumber {
      return familyHomeText("helpers.store.fromAge", ["age": String(Int(age))])
    }
    switch recruit["offeredTo"].text {
    case "adults": return familyHomeText("helpers.store.forAdults")
    case "supervised": return familyHomeText("helpers.store.forChildren")
    default: return familyHomeText("helpers.store.forEveryone")
    }
  }

  @ViewBuilder private var switches: some View {
    Text(familyHouseText("setup.helpers.willBeAble", ["name": name]))
      .nessieText(.labelStrong, .inkMuted).nessiePageMargin()
    ForEach(Array(access.enumerated()), id: \.offset) { _, offer in
      let label = familyHelperAccessLabel(offer["access"].text)
      if offer["canGrant"].yes {
        NessieSwitchRow(label, isOn: Binding(
          get: { allowed(offer) },
          set: { chosen[offer["access"].text] = $0 }))
      } else {
        NessieListRow(label, titleLines: 3)
      }
    }
    if access.contains(where: { $0["access"].text == "browser" }) {
      Text(familyHouseText("setup.helpers.browserLater", ["name": name]))
        .nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
  }

  private func add() {
    guard !adding else { return }
    adding = true
    problem = nil
    let granted = access.filter(allowed).map { $0["access"].text }
    Task { @MainActor in
      defer { adding = false }
      do {
        let body: [String: Any] = granted.isEmpty ? [:] : ["access": granted]
        try await api.get("/api/v1/agents/recruits/" + ClientsLink.segment(key) + "/hire", "POST", body)
        guard api.isActive else { return }
        added()
      } catch {
        guard api.isActive else { return }
        let taken = (error as? ChatFailure)?.code == "RECRUIT_NAME_TAKEN"
        problem = familyHouseText(
          taken ? "setup.helpers.nameTaken" : "setup.helpers.addFailed", ["name": name])
      }
    }
  }
}
