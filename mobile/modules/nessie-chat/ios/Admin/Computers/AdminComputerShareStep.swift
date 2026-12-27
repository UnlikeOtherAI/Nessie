import NessieUI
import SwiftUI

/// The last step of adding a computer: the whole team, named people, or only the owner for now.
struct AdminComputerShareStep: View {
  let session: AdminSession
  let executorID: String
  let machine: String
  /// The query of the computer's page to open, or an empty string for its overview.
  let done: (String) -> Void
  @State private var everyone = false
  @State private var chosen: Set<String> = []
  @State private var search = ""
  @StateObject private var actions = AdminComputerActions()

  private struct Choices {
    let people: [ChatValue]
    let onlyOwner: Bool
    let everyone: Bool
  }

  private func label(_ person: ChatValue) -> String {
    [person["displayName"].text, person["email"].text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessiePageHeader(
        adminText("computersHome.add.share.title", ["machine": machine]),
        subtitle: adminText("computersHome.add.share.text"))
      AdminComputerLoad(
        id: executorID, failure: adminText("computersHome.sharing.loadFailed"), retainOnFailure: false,
        load: read
      ) { choices in
        form(choices)
      }
      .id(actions.revision)
    }
  }

  @ViewBuilder private func form(_ choices: Choices) -> some View {
    let query = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let shown = choices.people.filter { query.isEmpty || label($0).lowercased().contains(query) }
    let pending = chosen.intersection(choices.people.map(\.id))
    let addTeam = everyone && !choices.everyone
    let nothing = !addTeam && pending.isEmpty
    let busy = actions.busy != nil
    NessieSection {
      NessieSwitchRow(
        adminText("computersHome.add.share.everyone", ["team": session.viewer.teamName]),
        isOn: choices.everyone ? .constant(true) : $everyone,
        lockedReason: choices.everyone ? adminText("computerPage.people.everyoneHint") : nil)
    }.disabled(busy)
    NessieFormField(adminText("computersHome.add.share.people")) {
      NessieTextField(adminText("computersHome.add.share.search"), text: $search)
    }
    .disabled(busy).nessiePageMargin()
    if !shown.isEmpty {
      NessieSection {
        ForEach(shown, id: \.id) { person in
          NessieSwitchRow(
            label(person),
            isOn: Binding(
              get: { chosen.contains(person.id) },
              set: { if $0 { chosen.insert(person.id) } else { chosen.remove(person.id) } }))
        }
      }.disabled(busy)
    }
    if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
    NessieNotice(adminText("computersHome.add.share.next")).nessiePageMargin()
    if nothing && choices.onlyOwner && !busy {
      AdminComputerButton(title: adminText("computersHome.add.share.onlyMe"), variant: .secondary) { done("") }
    }
    AdminComputerButton(
      title: busy ? adminText("computersHome.add.share.saving") : adminText("computersHome.add.share.save"),
      busy: busy
    ) {
      if nothing { done("?tab=agents") } else { save(addTeam: addTeam, pending: pending) }
    }
  }

  private func access() async throws -> ChatValue {
    let sharing = try await AdminComputerSharing.read(session, executorID)
    guard sharing["executorId"].text == executorID, sharing["teamId"].text == session.viewer.teamID else {
      throw URLError(.cannotParseResponse)
    }
    return sharing
  }

  private func available(_ sharing: ChatValue) -> Set<String> {
    let granted = sharing["people"].items.map { $0["userId"].text }
    let offered = sharing["availablePeople"].items.map { $0["userId"].text }
    return Set(offered).subtracting(granted).subtracting([session.viewer.userID, sharing["ownerUserId"].text])
  }

  private func read() async throws -> Choices {
    let sharing = try await access()
    let users = try await session.get("/api/v1/identity/users")
    let allowed = available(sharing)
    let team = sharing["everyone"].yes
    let owner = sharing["ownerUserId"].text
    let onlyOwner = !team && owner == session.viewer.userID && sharing["projects"].items.isEmpty
      && sharing["people"].items.allSatisfy { $0["userId"].text == owner }
    return Choices(people: users.items.filter { allowed.contains($0.id) }, onlyOwner: onlyOwner, everyone: team)
  }

  private func save(addTeam: Bool, pending: Set<String>) {
    actions.run("share", session, failure: adminText("computersHome.add.share.failed")) {
      let sharing = try await access()
      let remaining = pending.subtracting(sharing["people"].items.map { $0["userId"].text })
      guard remaining.isSubset(of: available(sharing)) else { throw URLError(.badServerResponse) }
      if addTeam && !sharing["everyone"].yes {
        try await AdminComputerSharing.change(session, executorID, ["kind": "team", "enabled": true])
      }
      for userID in remaining.sorted() {
        let change: [String: Any] = ["kind": "person", "userId": userID, "role": "use"]
        try await AdminComputerSharing.change(session, executorID, change)
      }
      done("?tab=agents")
    }
  }
}
