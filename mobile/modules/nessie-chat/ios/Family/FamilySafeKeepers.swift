import NessieUI
import SwiftUI
import UIKit

/// Who can open the Safe: parents always, other grown-ups when a parent lets them in.
struct FamilySafeKeepers: View {
  @ObservedObject var store: FamilySafeStore
  let projectID: String
  let changed: () -> Void

  @State private var busy = ""
  @State private var problem: String?
  @State private var photos: [String: UIImage] = [:]

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyHouseText("safe.keepers." + key, values)
  }

  var body: some View {
    NessieLoadState(store.keepers, retry: changed, content: { list in
      NessieNotice(word("intro")).nessiePageMargin()
      if let problem { FamilyRefusalLine(text: problem) }
      NessieSection(word("parents")) {
        ForEach(list.parents) { person in
          NessieListRow(
            person.name, subtitle: word("always"),
            leading: .avatar(
              NessieAvatar(name: person.name, image: photos[person.id].map { Image(uiImage: $0) })))
        }
      }
      .task(id: list.parents.map(\.id)) { await loadPhotos(list.parents) }
      NessieSection(word("grownUps"), footer: word("childrenNote")) {
        if list.grownUps.isEmpty { NessieListRow(word("none")) }
        ForEach(list.grownUps) { person in
          let inSafe = list.members.contains(person.id)
          NessieSwitchRow(
            word("switch", ["name": person.name]), detail: word(inSafe ? "in" : "out"),
            isOn: Binding(get: { inSafe }, set: { next in Task { await set(person, next) } }))
          .disabled(!busy.isEmpty)
        }
      }
    })
  }

  /// The parents' own photos, where they have one. A missing picture is drawn as initials.
  @MainActor private func loadPhotos(_ people: [FamilySafePerson]) async {
    for person in people {
      guard let photo = ChatAvatarSpec.person(id: person.id), let spec = ChatAvatarSpec(decoding: photo),
        let image = await ChatAvatarStore.shared.image(store.api, paths: spec.paths)
      else { continue }
      photos[person.id] = image
    }
  }

  @MainActor private func set(_ person: FamilySafePerson, _ next: Bool) async {
    guard busy.isEmpty else { return }
    busy = person.id
    problem = nil
    defer { busy = "" }
    let members = "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/members"
    do {
      if next {
        try await store.api.get(members, "POST", ["userId": person.id])
      } else {
        try await store.api.get(members + "/" + ClientsLink.segment(person.id), "DELETE")
      }
    } catch {
      guard store.api.isActive else { return }
      problem = word(next ? "addFailed" : "removeFailed", ["name": person.name])
    }
    guard store.api.isActive else { return }
    changed()
  }
}
