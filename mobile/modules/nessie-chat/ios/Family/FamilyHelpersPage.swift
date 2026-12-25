import NessieFamilyUI
import NessieUI
import SwiftUI

/// A helper on Nessie's shelf the family has not added yet.
struct FamilyShelfOffer: Identifiable, Equatable {
  let recruit: ChatValue
  var key: String { recruit["key"].text }
  var id: String { key }
  var name: String { familyText("shell.helpers." + key) }
  var job: String { familyText("helpers.helper." + key + ".job") }
  var about: String { familyText("helpers.helper." + key + ".about") }

  /// What the family can still add: a listing this app has words for, not hired yet, and whose
  /// job needs nothing the family could not give it.
  static func shelf(_ recruits: [ChatValue]) -> [FamilyShelfOffer] {
    recruits.filter {
      FamilyHelpers.keys.contains($0["key"].text) && $0["hiredAgentId"].text.isEmpty
        && !$0["hireAccessRequired"].yes
    }.map(FamilyShelfOffer.init)
  }

  /// An access starts allowed when this person may give it, except using websites, which a
  /// parent switches on later (`accessStartsAllowed`).
  static func startsAllowed(_ access: ChatValue) -> Bool {
    access["canGrant"].yes && access["access"].text != "browser"
  }
}

/// `/family/helpers` — the helpers the family has, and for a grown-up the shelf to add more
/// from. A child gets no shelf: they see the helpers they may use, one tap from each chat.
struct FamilyHelpersPage: View {
  let api: ChatAPI
  /// `add` opens on the shelf.
  let asked: String
  let navigate: (String) -> Void

  private struct Loaded {
    let viewer: FamilyViewer
    let helpers: [FamilyHelper]
    /// Nil when the shelf could not be read.
    let shelf: [FamilyShelfOffer]?
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var chosenTab: String?
  @State private var offer: FamilyShelfOffer?
  @State private var opening = false
  @State private var refusal: String?
  @State private var toast: NessieToast?

  private var tab: Binding<String> {
    Binding(get: { chosenTab ?? (asked == "add" ? "add" : "mine") }, set: { chosenTab = $0 })
  }

  var body: some View {
    FamilyScreen(
      familyText("helpers.title"), note: note, width: .full, spacing: FamSpace.pad, onRefresh: { await load() },
      content: {
      FamilyLoad(phase: phase, rows: 6, retry: { revision += 1 }, content: { loaded in
        if !loaded.viewer.supervised {
          NessieSegmentedControl(
            familyText("helpers.tabs.label"), selection: tab,
            options: [
              NessieOption("mine", familyText("helpers.tabs.mine")),
              NessieOption("add", familyText("helpers.tabs.add"))
            ]
          )
          .frame(maxWidth: 420)
        }
        if let refusal { FamilyRefusal(refusal) }
        if tab.wrappedValue == "add", !loaded.viewer.supervised { shelf(loaded) } else { mine(loaded) }
      })
      .nessiePageMargin()
    })
    .sheet(item: $offer) { offer in
      FamilyAddHelperSheet(api: api, offer: offer) { added in
        self.offer = nil
        guard let added else { return }
        toast = NessieToast(familyText("helpers.store.added", ["name": added]))
        chosenTab = "mine"
        revision += 1
      }
    }
    .nessieToast($toast)
    .task(id: revision) { await load() }
  }

  /// How many the family has, for a grown-up.
  private var note: String? {
    guard case .loaded(let loaded) = phase, !loaded.viewer.supervised else { return nil }
    return familyCount("helpers.subtitle", loaded.helpers.count + 1)
  }

  private var columns: [GridItem] {
    [GridItem(.adaptive(minimum: 300), spacing: FamSpace.pad, alignment: .top)]
  }

  private func mine(_ loaded: Loaded) -> some View {
    let nessie = familyText("chat.nessie")
    return LazyVGrid(columns: columns, alignment: .leading, spacing: FamSpace.pad) {
      FamCard {
        FamilyHelperHead(name: nessie, job: familyText("helpers.nessie.job"), avatar: FamilyHelpers.nessie(.lg)) {
          FamButton(familyText("helpers.card.chat"), tone: .quiet, isCompact: true) {
            open(nessie) { try await FamilyHelpers.assistantChat(api).id }
          }
          .disabled(opening)
          .accessibilityLabel(familyText("helpers.card.chatWith", ["name": nessie]))
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.helper.nessie")
      ForEach(loaded.helpers) { helper in
        FamilyHelperCard(
          api: api, helper: helper, parent: loaded.viewer.parent, opening: opening,
          chat: { open(helper.name) { try await FamilyHelpers.chat(with: helper.id, api) } },
          changed: { revision += 1 })
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityLabel(familyText("helpers.tabs.mine"))
    .accessibilityIdentifier("family.helpers.mine")
  }

  @ViewBuilder private func shelf(_ loaded: Loaded) -> some View {
    if let shelf = loaded.shelf {
      if shelf.isEmpty {
        FamEmpty(familyText("helpers.store.allAdded"), icon: .checkCircle)
      } else {
        LazyVGrid(columns: columns, alignment: .leading, spacing: FamSpace.pad) {
          ForEach(shelf) { shelfCard($0) }
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(familyText("helpers.tabs.add"))
        .accessibilityIdentifier("family.helpers.shelf")
      }
    } else {
      FamWaiting(failed: familyText("helpers.storeError")) { revision += 1 }
    }
  }

  private func shelfCard(_ offer: FamilyShelfOffer) -> some View {
    FamCard {
      FamilyHelperHead(
        name: offer.name, job: offer.job,
        avatar: FamilyHelpers.avatar(name: offer.name, key: offer.key, size: .lg)
      ) {
        if !offer.recruit["available"].yes {
          Text(familyText("helpers.store.notReady")).famText(.note, \.inkMuted)
        } else if offer.recruit["canHire"].yes {
          FamButton(familyText("helpers.store.add"), isCompact: true) { self.offer = offer }
            .accessibilityLabel(familyText("helpers.store.addNamed", ["name": offer.name]))
        }
      }
      Text(offer.about).famText(.note, \.inkMuted).fixedSize(horizontal: false, vertical: true)
      Text(FamilyHelpers.audience(offer.recruit)).famText(.small, \.inkMuted, weight: .medium)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.helper.offer." + offer.key)
  }

  private func open(_ name: String, _ find: @escaping () async throws -> String) {
    opening = true
    refusal = nil
    Task { @MainActor in
      defer { opening = false }
      let channel = (try? await find()) ?? ""
      guard api.isActive else { return }
      if channel.isEmpty {
        refusal = familyText("helpers.card.chatFailed", ["name": name])
      } else {
        navigate(FamilyRoute.conversation(channel))
      }
    }
  }

  @MainActor private func load() async {
    do {
      async let listings = try? FamilyHelpers.recruits(api)
      async let reader = FamilyViewer.load(api)
      let agents = try await api.get("/api/v1/agents").items
      let viewer = try await reader
      let recruits = await listings
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(
        viewer: viewer, helpers: FamilyHelpers.build(agents: agents, recruits: recruits ?? []),
        shelf: recruits.map(FamilyShelfOffer.shelf)))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("helpers.error"))
    }
  }
}

/// Add a helper: who it is, what it will be able to do from the start, and what a parent can
/// allow later. Nothing is added until the person says so.
struct FamilyAddHelperSheet: View {
  let api: ChatAPI
  let offer: FamilyShelfOffer
  /// Closed: the new helper's name when it was added.
  let close: (String?) -> Void

  @State private var adding = false
  @State private var refusal: String?

  private var access: [ChatValue] { offer.recruit["access"].items }

  var body: some View {
    NessieSheetScaffold(
      familyText("helpers.access.title", ["name": offer.name]), subtitle: offer.job,
      confirm: NessieSheetAction(
        familyText(adding ? "helpers.store.adding" : "helpers.access.confirm", ["name": offer.name]),
        disabled: adding, isLoading: adding
      ) { Task { await add() } },
      onClose: { close(nil) },
      content: {
        NessieRowLayout {
          FamilyHelpers.avatar(name: offer.name, key: offer.key, size: .xl)
        } content: {
          Text(offer.about).nessieText(.body, .ink)
        } trailing: {
          EmptyView()
        }
        if !access.isEmpty {
          NessieSection(familyText("helpers.access.willBeAble", ["name": offer.name])) {
            ForEach(access, id: \.self) { line in
              NessieListRow(
                FamilyHelpers.accessLine(line["access"].text), subtitle: note(line),
                leading: .icon(line["canGrant"].yes ? .check : .lock, tone: .neutral), titleLines: 3,
                subtitleLines: 3)
            }
          }
        }
        if access.contains(where: { !$0["canGrant"].yes }) {
          Text(familyText("helpers.access.addWithoutRest", ["name": offer.name]))
            .nessieText(.footnote, .inkMuted)
            .nessiePageMargin()
        }
        if let refusal { FamilyRefusalLine(text: refusal) }
      })
  }

  private func note(_ line: ChatValue) -> String? {
    if !line["canGrant"].yes { return familyText("helpers.access.parentLater") }
    return FamilyShelfOffer.startsAllowed(line) ? nil : familyText("helpers.access.offToStart")
  }

  @MainActor private func add() async {
    adding = true
    refusal = nil
    defer { adding = false }
    do {
      let hired = try await api.get(
        "/api/v1/agents/recruits/" + ClientsLink.segment(offer.key) + "/hire", "POST",
        ["access": access.filter(FamilyShelfOffer.startsAllowed).map { $0["access"].text }])
      guard api.isActive else { return }
      close(hired["name"].text.isEmpty ? offer.name : hired["name"].text)
    } catch {
      guard api.isActive else { return }
      let taken = (error as? ChatFailure)?.code == "RECRUIT_NAME_TAKEN"
      refusal = familyText(taken ? "helpers.store.nameTaken" : "helpers.store.addFailed", ["name": offer.name])
    }
  }
}
