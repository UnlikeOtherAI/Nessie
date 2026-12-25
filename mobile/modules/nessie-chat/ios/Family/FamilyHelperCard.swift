import NessieFamilyUI
import NessieUI
import SwiftUI

/// The top of a helper's card, in the family and on the shelf: its portrait, its name and its job
/// with the one thing to do with it beside them.
struct FamilyHelperHead<Action: View>: View {
  let name: String
  let job: String
  let avatar: NessieAvatar
  @ViewBuilder let action: Action

  var body: some View {
    HStack(spacing: 14) {
      avatar.accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 1) {
        Text(name).famText(.section, \.ink).accessibilityAddTraits(.isHeader)
        if !job.isEmpty { Text(job).famText(.note, \.inkMuted) }
      }
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      action
    }
  }
}

/// One of the family's helpers on its card: Chat, what it has been allowed to do, whether it
/// emails this person what it finds, and for a parent its name and the way to remove it. Each
/// switch saves when pressed. The access rows are the helper's own setup list, so someone who may
/// not change one sees how it stands and that a parent can.
struct FamilyHelperCard: View {
  let api: ChatAPI
  let helper: FamilyHelper
  let parent: Bool
  /// A chat is being opened, from this card or another.
  let opening: Bool
  let chat: () -> Void
  /// The helper was renamed or removed.
  let changed: () -> Void

  @State private var access: [ChatValue] = []
  @State private var accessFailed = false
  @State private var emails: ChatValue?
  @State private var busy: Set<String> = []
  @State private var renaming = false
  @State private var name = ""
  @State private var saving = false
  @State private var renameRefusal: String?
  @State private var confirmRemove = false
  @State private var refusal: String?

  private var agent: String { ClientsLink.segment(helper.id) }

  var body: some View {
    FamCard {
      FamilyHelperHead(name: helper.name, job: helper.job, avatar: helper.avatar(.lg)) {
        FamButton(familyText("helpers.card.chat"), tone: .quiet, isCompact: true, action: chat)
          .disabled(opening)
          .accessibilityLabel(familyText("helpers.card.chatWith", ["name": helper.name]))
      }
      if accessFailed { Text(familyText("helpers.access.error")).famText(.note, \.inkMuted) }
      if !access.isEmpty || emailsShown {
        VStack(alignment: .leading, spacing: FamSpace.hair) {
          if !access.isEmpty {
            Text(familyText("helpers.access.cardHeading", ["name": helper.name])).famText(.small, \.inkMuted)
          }
          FamRows {
            ForEach(access, id: \.self) { accessRow($0) }
            if emailsShown { emailRow }
          }
        }
      }
      if let refusal { FamilyRefusal(refusal) }
      if parent {
        HStack(spacing: FamSpace.page) {
          FamLink(familyText("helpers.card.rename")) {
            name = helper.name
            renameRefusal = nil
            renaming = true
          }
          .accessibilityLabel(familyText("helpers.card.renameNamed", ["name": helper.name]))
          FamLink(familyText("helpers.card.remove")) { confirmRemove = true }
            .accessibilityLabel(familyText("helpers.card.removeNamed", ["name": helper.name]))
        }
      }
    }
    .nessieSheet(
      familyText("helpers.card.renameNamed", ["name": helper.name]), isPresented: $renaming, size: .medium,
      confirm: NessieSheetAction(
        familyText(saving ? "helpers.rename.saving" : "helpers.rename.save"),
        disabled: saving || newName.isEmpty || newName == helper.name, isLoading: saving
      ) { Task { await rename() } }
    ) {
      NessieFormField(familyText("helpers.rename.label"), error: renameRefusal) {
        NessieTextField(helper.name, text: $name)
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      familyText("helpers.remove.title", ["name": helper.name]), isPresented: $confirmRemove,
      message: familyText("helpers.remove.body", ["name": helper.name]),
      confirmTitle: familyText("helpers.remove.confirm"), cancelTitle: familyText("helpers.remove.cancel")
    ) { Task { await remove() } }
    .task(id: helper.id) { await load() }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.helper." + (helper.key ?? helper.id))
  }

  private func accessRow(_ row: ChatValue) -> some View {
    let kind = row["access"].text
    let allowed = row["done"].yes
    let mine = row["canAct"].yes
    return FamSwitchRow(
      FamilyHelpers.accessLine(kind),
      note: mine ? nil : familyText(allowed ? "helpers.access.allowed" : "helpers.access.askParent"),
      isOn: allowed, isBusy: busy.contains(kind), change: mine ? { allow(kind, $0) } : nil)
  }

  /// Shown when the helper can email its finds, or already does.
  private var emailsShown: Bool {
    guard let emails else { return false }
    return emails["unavailable"].isNull || emails["subscribed"].yes
  }

  private var emailRow: some View {
    let isOn = emails?["subscribed"].yes == true
    return FamSwitchRow(
      familyText("helpers.emails.label", ["name": helper.name]),
      note: isOn ? familyText("helpers.emails.on") : familyText("helpers.emails.off", ["name": helper.name]),
      isOn: isOn, isBusy: busy.contains("emails"), change: subscribe)
  }

  private var newName: String { String(name.trimmingCharacters(in: .whitespacesAndNewlines).prefix(80)) }

  private func allow(_ kind: String, _ enabled: Bool) {
    busy.insert(kind)
    refusal = nil
    Task { @MainActor in
      defer { busy.remove(kind) }
      let path = "/api/v1/agents/recruits/agents/" + agent + "/access/" + ClientsLink.segment(kind)
      let done = (try? await api.get(path, "PUT", ["enabled": enabled])) != nil
      guard api.isActive else { return }
      if !done { refusal = familyText("helpers.access.failed") }
      await readAccess()
    }
  }

  private func subscribe(_ subscribed: Bool) {
    busy.insert("emails")
    refusal = nil
    Task { @MainActor in
      defer { busy.remove("emails") }
      let path = "/api/v1/comms/agents/" + agent + "/email-subscription"
      let answer = try? await api.get(path, "PUT", ["subscribed": subscribed])
      guard api.isActive else { return }
      if let answer { emails = answer } else { refusal = familyText("helpers.emails.failed") }
    }
  }

  @MainActor private func rename() async {
    saving = true
    renameRefusal = nil
    defer { saving = false }
    do {
      try await api.get("/api/v1/agents/" + agent, "PUT", ["name": newName])
      guard api.isActive else { return }
      renaming = false
      changed()
    } catch {
      guard api.isActive else { return }
      renameRefusal = familyText("helpers.rename.failed")
    }
  }

  @MainActor private func remove() async {
    do {
      try await api.get("/api/v1/agents/" + agent + "?deleteDocuments=true", "DELETE")
      guard api.isActive else { return }
      changed()
    } catch {
      guard api.isActive else { return }
      refusal = familyText("helpers.remove.failed", ["name": helper.name])
    }
  }

  @MainActor private func readAccess() async {
    let setup = try? await api.get("/api/v1/agents/recruits/agents/" + agent + "/setup")
    guard api.isActive, !Task.isCancelled else { return }
    if let setup { access = setup["items"].items.filter { $0["kind"].text == "access" } }
    accessFailed = setup == nil && access.isEmpty
  }

  @MainActor private func load() async {
    async let finds = try? api.get("/api/v1/comms/agents/" + agent + "/email-subscription")
    if helper.key != nil { await readAccess() }
    let answer = await finds
    guard api.isActive, !Task.isCancelled else { return }
    emails = answer
  }
}
