import NessieUI
import SwiftUI

/// What whoever manages a chat the family made can do to it: give it a name, add people and
/// helpers, and leave. Each is the room's own writer, so the server's rules decide.
struct FamilyChatManage: ViewModifier {
  enum Sheet { case rename, add, leave }

  let api: ChatAPI
  let chat: FamilyChat?
  let users: [ChatValue]
  let helpers: [FamilyHelper]
  @Binding var sheet: Sheet?
  let changed: () -> Void
  let left: () -> Void

  @State private var name = ""
  @State private var people: Set<String> = []
  @State private var chosenHelpers: Set<String> = []
  @State private var busy = false
  @State private var error: String?
  @State private var toast: NessieToast?

  private var channel: ChatValue { chat?.channel ?? .null }

  private func shows(_ which: Sheet) -> Binding<Bool> {
    Binding(get: { sheet == which }, set: { if !$0, sheet == which { sheet = nil } })
  }

  private func isIn(_ member: ChatValue) -> Bool {
    member["channelIds"].items.contains { $0.text == channel.id }
  }

  private var peopleToAdd: [ChatValue] {
    users.filter { $0.id != api.userID && $0["deactivatedAt"].text.isEmpty && !isIn($0) }
  }

  /// Helpers join only where this person may bind one.
  private var helpersToAdd: [FamilyHelper] {
    channel["viewerCanManageAgents"].yes ? helpers.filter { !isIn($0.agent) } : []
  }

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        familyText("chat.manage.renameTitle"), isPresented: shows(.rename), size: .medium,
        confirm: NessieSheetAction(familyText("chat.manage.save"), disabled: busy, isLoading: busy) {
          Task { await rename() }
        }
      ) {
        NessieFormField(familyText("chat.manage.nameLabel"), error: error) {
          NessieTextField(familyText("chat.new.namePlaceholder"), text: $name)
        }
        .nessiePageMargin()
      }
      .nessieSheet(
        familyText("chat.manage.addTitle"), isPresented: shows(.add), size: .large,
        confirm: NessieSheetAction(
          familyText("chat.manage.add"), disabled: busy || (people.isEmpty && chosenHelpers.isEmpty),
          isLoading: busy
        ) { Task { await add() } }
      ) {
        if peopleToAdd.isEmpty && helpersToAdd.isEmpty {
          NessieEmptyState(familyText("chat.manage.nobodyToAdd"), icon: .users)
        }
        if !peopleToAdd.isEmpty {
          NessieSection(familyText("chat.new.who")) {
            ForEach(peopleToAdd, id: \.id) { person in
              NessieChoiceRow(person["displayName"].text, kind: .multiple, isSelected: people.contains(person.id)) {
                people.formSymmetricDifference([person.id])
              }
            }
          }
        }
        if !helpersToAdd.isEmpty {
          NessieSection(familyText("chat.new.helpers")) {
            ForEach(helpersToAdd) { helper in
              NessieChoiceRow(
                helper.name, detail: helper.job, kind: .multiple, isSelected: chosenHelpers.contains(helper.id)
              ) { chosenHelpers.formSymmetricDifference([helper.id]) }
            }
          }
        }
        if let error { FamilyRefusalLine(text: error) }
      }
      .nessieConfirm(
        familyText("chat.manage.leaveTitle"), isPresented: shows(.leave),
        message: familyText("chat.manage.leaveBody"), confirmTitle: familyText("chat.manage.leaveConfirm"),
        cancelTitle: familyText("chat.manage.cancel")
      ) { Task { await leave() } }
      .nessieToast($toast)
      .onChange(of: sheet) { _, opened in
        guard opened != nil else { return }
        name = channel["topic"].text
        people = []
        chosenHelpers = []
        error = nil
      }
  }

  private var room: String { "/api/v1/messaging/channels/" + ClientsLink.segment(channel.id) }

  @MainActor private func rename() async {
    let next = String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
    busy = true
    defer { busy = false }
    do {
      try await api.get(room, "PATCH", ["topic": next])
      guard api.isActive else { return }
      sheet = nil
      changed()
    } catch {
      guard api.isActive else { return }
      self.error = familyText("chat.manage.failed")
    }
  }

  /// Everyone ticked is added one by one; whoever was refused stays ticked, and the sheet says so.
  @MainActor private func add() async {
    busy = true
    error = nil
    defer { busy = false }
    for person in people {
      let added = (try? await api.get(room + "/members", "POST", ["userId": person])) != nil
      if added { people.remove(person) }
    }
    for helper in chosenHelpers {
      let path = "/api/v1/agents/" + ClientsLink.segment(helper) + "/bindings"
      let added = (try? await api.get(path, "POST", ["channelId": channel.id])) != nil
      if added { chosenHelpers.remove(helper) }
    }
    guard api.isActive else { return }
    changed()
    if people.isEmpty && chosenHelpers.isEmpty {
      sheet = nil
    } else {
      error = familyText("chat.manage.failed")
    }
  }

  @MainActor private func leave() async {
    do {
      try await api.get(room + "/members/" + ClientsLink.segment(api.userID), "DELETE")
      guard api.isActive else { return }
      left()
    } catch {
      guard api.isActive else { return }
      sheet = nil
      toast = NessieToast(familyText("chat.manage.failed"))
    }
  }
}

extension FamilyChatManage.Sheet: Equatable {}
