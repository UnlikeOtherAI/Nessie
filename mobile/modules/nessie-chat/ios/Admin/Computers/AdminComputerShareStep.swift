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
  @State private var people: [ChatValue] = []
  @State private var busy = false
  @State private var failed = false

  private var nothing: Bool { !everyone && chosen.isEmpty }

  private var shown: [ChatValue] {
    let query = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    guard !query.isEmpty else { return people }
    return people.filter { label($0).lowercased().contains(query) }
  }

  private func label(_ person: ChatValue) -> String {
    [person["displayName"].text, person["email"].text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessiePageHeader(
        adminText("computersHome.add.share.title", ["machine": machine]),
        subtitle: adminText("computersHome.add.share.text"))
      NessieSection {
        NessieSwitchRow(
          adminText("computersHome.add.share.everyone", ["team": session.viewer.teamName]), isOn: $everyone)
      }
      NessieFormField(adminText("computersHome.add.share.people")) {
        NessieTextField(adminText("computersHome.add.share.search"), text: $search)
      }
      .nessiePageMargin()
      if !shown.isEmpty {
        NessieSection {
          ForEach(shown, id: \.id) { person in
            NessieSwitchRow(
              label(person),
              isOn: Binding(
                get: { chosen.contains(person.id) },
                set: { if $0 { chosen.insert(person.id) } else { chosen.remove(person.id) } }))
          }
        }
      }
      if failed { NessieNotice(adminText("computersHome.add.share.failed"), tone: .danger).nessiePageMargin() }
      NessieNotice(adminText("computersHome.add.share.next")).nessiePageMargin()
      if nothing {
        AdminComputerButton(title: adminText("computersHome.add.share.onlyMe"), variant: .secondary) { done("") }
      }
      AdminComputerButton(
        title: busy ? adminText("computersHome.add.share.saving") : adminText("computersHome.add.share.save"),
        busy: busy
      ) { Task { await save() } }
    }
    .task(id: executorID) { await read() }
  }

  private func read() async {
    guard let sharing = try? await AdminComputerSharing.read(session, executorID),
      let users = try? await session.get("/api/v1/identity/users")
    else { return }
    let allowed = Set(sharing["availablePeople"].items.map { $0["userId"].text })
    people = users.items.filter { allowed.contains($0.id) && $0.id != session.viewer.userID }
  }

  @MainActor private func save() async {
    guard !busy else { return }
    if nothing {
      done("?tab=agents")
      return
    }
    busy = true
    failed = false
    defer { busy = false }
    do {
      if everyone {
        try await AdminComputerSharing.change(session, executorID, ["kind": "team", "enabled": true])
      }
      for userID in chosen.sorted() {
        let change: [String: Any] = ["kind": "person", "userId": userID, "role": "use"]
        try await AdminComputerSharing.change(session, executorID, change)
      }
      done("?tab=agents")
    } catch {
      failed = true
    }
  }
}
