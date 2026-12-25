import NessieUI
import SwiftUI

/// Setup's "Your email and calendar", for grown-ups only: connect Google or Microsoft with mail
/// and the calendar in one consent; once an account is connected, what the family sees of the
/// calendar, with Everything suggested and nothing chosen for the person.
struct FamilySetupEmail: View {
  let api: ChatAPI
  let visibility: String
  let save: (String) async -> Void

  @State private var connected = false

  var body: some View {
    NessieSection(familyText("setup.email.title"), footer: familyText("setup.email.private")) {
      Text(familyText("setup.email.lede")).nessieText(.body, .ink).familyCardBlock()
      FamilyAccounts(api: api, setup: true, connected: { connected = $0 })
      FamilySetupMailbox(api: api)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.setup.email")
    FamilyCalendarSharing(
      words: "setup.sharing", stored: visibility,
      footer: familyText(connected ? "setup.sharing.suggested" : "setup.sharing.noCalendarYet"), save: save)
  }
}

/// Setup's "Pick your first helpers", for the parent who made the family: the three household
/// helpers, each added through the shelf's own sheet, which says what it will be able to do.
struct FamilySetupHelpers: View {
  let api: ChatAPI

  @State private var phase: NessieLoadPhase<[ChatValue]> = .loading
  @State private var revision = 0
  @State private var offer: FamilyShelfOffer?

  var body: some View {
    NessieSection(familyText("setup.helpers.title"), footer: familyText("setup.helpers.more")) {
      Text(familyText("setup.helpers.ledeNoAnswers")).nessieText(.body, .ink).familyCardBlock()
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { recruits in
        let listed = FamilySetup.suggested.compactMap { key in
          recruits.first { $0["key"].text == key && !$0["hireAccessRequired"].yes }
        }
        if listed.isEmpty {
          Text(familyText("setup.helpers.none")).nessieText(.body, .inkMuted).familyCardBlock()
        }
        ForEach(listed, id: \.["key"].text) { recruit in row(FamilyShelfOffer(recruit: recruit)) }
      })
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.setup.helpers")
    .sheet(item: $offer) { offer in
      FamilyAddHelperSheet(api: api, offer: offer) { added in
        self.offer = nil
        if added != nil { revision += 1 }
      }
    }
    .task(id: revision) { await load() }
  }

  private func row(_ offer: FamilyShelfOffer) -> NessieListRow {
    let avatar = FamilyHelpers.avatar(name: offer.name, key: offer.key, size: .lg)
    if !offer.recruit["hiredAgentId"].text.isEmpty {
      return NessieListRow(
        offer.name, subtitle: familyText("setup.helpers.added", ["name": offer.name]), leading: .avatar(avatar),
        accessory: .check)
    }
    if !offer.recruit["available"].yes {
      return NessieListRow(
        offer.name, subtitle: offer.job, leading: .avatar(avatar),
        accessory: .pill(familyText("setup.helpers.notReady"), tone: .neutral))
    }
    return NessieListRow(
      offer.name, subtitle: offer.job, leading: .avatar(avatar),
      accessory: .pill(familyText("setup.helpers.add"), tone: .accent)
    ) { self.offer = offer }
  }

  @MainActor private func load() async {
    do {
      let recruits = try await FamilyHelpers.recruits(api)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(recruits)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("setup.helpers.loadFailed"))
    }
  }
}

/// Setup's "Add your family": who is in it, who is invited, and the same two forms the People
/// page has. The first grown-up a new family invites is usually the other parent.
struct FamilySetupPeople: View {
  let api: ChatAPI

  private struct Loaded {
    let roster: FamilyRoster
    let waiting: [FamilyInvitation]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var inviting: FamilyInviteSheet.Kind?

  var body: some View {
    NessieSection(familyText("setup.people.title"), footer: familyText("setup.people.supervision")) {
      Text(familyText("setup.people.lede")).nessieText(.body, .ink).familyCardBlock()
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { loaded in
        ForEach(loaded.roster.members) { member in
          NessieListRow(
            member.name, subtitle: familyText("setup.people.roles." + Self.role(member.role)),
            leading: .avatar(member.avatar))
        }
        ForEach(loaded.waiting) { invitation in
          NessieListRow(
            invitation.name, subtitle: familyText("parents.people.invitedAs." + invitation.role),
            leading: .icon(.mail, tone: .neutral))
        }
        NessieButtonRow {
          NessieButton(familyText("parents.people.inviteGrownUp"), icon: .personAdd, variant: .tinted) {
            inviting = .grownUp
          }
          NessieButton(familyText("parents.people.addChild"), icon: .plus, variant: .tinted) { inviting = .child }
        }
        .familyCardBlock()
      })
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.setup.people")
    .sheet(item: $inviting) { kind in
      FamilyInviteSheet(api: api, kind: kind, seats: seats, opensOnParent: true) { sent in
        inviting = nil
        if sent { revision += 1 }
      }
    }
    .task(id: revision) { await load() }
  }

  private var seats: Int {
    guard case .loaded(let loaded) = phase else { return 0 }
    return loaded.roster.adults.count + loaded.waiting.filter { $0.role != "child" }.count
  }

  private static func role(_ role: FamilyMember.Role) -> String {
    switch role {
    case .parent: return "parent"
    case .grownUp: return "grown-up"
    case .child: return "child"
    }
  }

  @MainActor private func load() async {
    do {
      async let waiting = FamilyInvitation.waiting(api)
      let roster = try await FamilyRoster.load(api)
      let invited = await waiting
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(roster: roster, waiting: invited))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("setup.loadFailed"))
    }
  }
}
