import NessieUI
import SwiftUI

enum FamilyChatDialog { case rename, add, leave }

/// A group chat's three controls, which anyone in it may use: rename it, add people (and, for a
/// parent, helpers), or leave it.
struct FamilyChatManage: ViewModifier {
  let api: ChatAPI
  let open: FamilyOpenChat
  @Binding var dialog: FamilyChatDialog?
  let changed: () -> Void
  let left: () -> Void

  @State private var draft = ""
  @State private var people: Set<String> = []
  @State private var helpers: Set<String> = []
  @State private var busy = false
  @State private var failed = false

  private var channelPath: String { "/api/v1/messaging/channels/" + open.chat.id }

  private var addablePeople: [ChatValue] {
    let held = Set(open.chat.people.map(\.id))
    return FamilyChatChoices.people(open.users, viewer: open.viewer.userID).filter { !held.contains($0.id) }
  }

  /// A helper joins a room only by a parent's hand, and only one that can be in a room with others.
  private var addableHelpers: [ChatValue] {
    guard open.chat.channel["viewerCanManageAgents"].yes else { return [] }
    let held = Set(open.chat.helpers.map(\.id))
    return FamilyChatChoices.helpers(open.directory.agents, parent: open.viewer.parent).filter {
      !$0["dmAddressable"].yes && !$0["systemManaged"].yes && !held.contains($0.id)
    }
  }

  private func presented(_ kind: FamilyChatDialog) -> Binding<Bool> {
    Binding(get: { dialog == kind }, set: { if !$0 && dialog == kind { dialog = nil } })
  }

  func body(content: Content) -> some View {
    content
      .nessieSheet(
        familyText("chat.manage.renameTitle"), isPresented: presented(.rename),
        confirm: NessieSheetAction(
          familyText("chat.manage.save"),
          disabled: draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, isLoading: busy,
          action: rename)
      ) {
        NessieFormField(familyText("chat.manage.nameLabel"), error: failure) {
          NessieTextField(FamilyChats.name(open.chat), text: $draft)
        }
      }
      .nessieSheet(
        familyText("chat.manage.addTitle"), isPresented: presented(.add), size: .large,
        confirm: addAction
      ) {
        if addablePeople.isEmpty && addableHelpers.isEmpty {
          NessieEmptyState(familyText("chat.manage.nobodyToAdd"), icon: .users)
        } else {
          FamilyChoiceList(
            people: addablePeople, helpers: addableHelpers, chosenPeople: $people, chosenHelpers: $helpers)
          if let failure { FamilyRefusalLine(text: failure) }
        }
      }
      .nessieConfirm(
        familyText("chat.manage.leaveTitle"), isPresented: presented(.leave),
        message: familyText("chat.manage.leaveBody"), confirmTitle: familyText("chat.manage.leaveConfirm"),
        cancelTitle: familyText("chat.manage.cancel"), onConfirm: leave
      )
      .onChange(of: dialog) { _, shown in
        guard shown != nil else { return }
        draft = String(open.chat.channel["topic"].text.prefix(120))
        people = []
        helpers = []
        failed = false
      }
      .onChange(of: draft) { _, value in
        if value.count > 120 { draft = String(value.prefix(120)) }
      }
      .alert(familyText("chat.manage.failed"), isPresented: leaveFailed) {
        Button(familyText("chat.manage.cancel"), role: .cancel) {}
      }
  }

  private var failure: String? { failed ? familyText("chat.manage.failed") : nil }

  /// Leaving closes its question before the server answers, so a refusal is said on its own.
  private var leaveFailed: Binding<Bool> {
    Binding(get: { failed && dialog == nil }, set: { if !$0 { failed = false } })
  }

  private var addAction: NessieSheetAction? {
    if addablePeople.isEmpty && addableHelpers.isEmpty { return nil }
    return NessieSheetAction(
      familyText("chat.manage.add"), disabled: people.isEmpty && helpers.isEmpty, isLoading: busy, action: add)
  }

  private func rename() {
    let topic = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    perform({ try await api.get(channelPath, "PATCH", ["topic": topic]) }, then: changed)
  }

  private func add() {
    let userIDs = Array(people)
    let agentIDs = Array(helpers)
    perform(
      { try await FamilyChatWrites.add(api, channelID: open.chat.id, people: userIDs, helpers: agentIDs) },
      then: changed)
  }

  private func leave() {
    perform({ try await api.get(channelPath + "/members/" + open.viewer.userID, "DELETE") }, then: left)
  }

  private func perform<Value>(_ write: @escaping () async throws -> Value, then: @escaping () -> Void) {
    guard !busy else { return }
    busy = true
    failed = false
    Task { @MainActor in
      defer { busy = false }
      do {
        _ = try await write()
        dialog = nil
        then()
      } catch {
        failed = !Task.isCancelled && api.isActive
      }
    }
  }
}

/// The writes New chat and Add people share.
@MainActor enum FamilyChatWrites {
  static func add(_ api: ChatAPI, channelID: String, people: [String], helpers: [String]) async throws {
    for userID in people {
      try await api.get("/api/v1/messaging/channels/" + channelID + "/members", "POST", ["userId": userID])
    }
    for agentID in helpers {
      try await api.get("/api/v1/agents/" + agentID + "/bindings", "POST", ["channelId": channelID])
    }
  }
}
