import NessieUI
import SwiftUI

/// One helper's card: what it does, what it has been allowed to do, whether it emails this
/// person what it finds, and for a parent its name and the way to remove it. Each switch saves
/// when pressed. The access rows are the helper's own setup list, so someone who may not change
/// one sees how it stands and that a parent can.
struct FamilyHelperSheet: View {
  let api: ChatAPI
  let helper: FamilyHelper
  let parent: Bool
  /// Closed: true when the helper was renamed or removed.
  let close: (Bool) -> Void

  @State private var access: NessieLoadPhase<[ChatValue]> = .loading
  @State private var emails: ChatValue?
  @State private var busy: Set<String> = []
  @State private var name = ""
  @State private var saving = false
  @State private var saved = false
  @State private var confirmRemove = false
  @State private var refusal: String?
  @State private var changed = false

  private var agent: String { ClientsLink.segment(helper.id) }

  var body: some View {
    NessieSheetScaffold(
      helper.name, subtitle: helper.job.isEmpty ? nil : helper.job, onClose: { close(changed) }, content: {
      if !helper.about.isEmpty {
        NessieRowLayout {
          helper.avatar(.xl)
        } content: {
          Text(helper.about).nessieText(.body, .ink)
        } trailing: {
          EmptyView()
        }
      }
      if let refusal { FamilyRefusalLine(text: refusal) }
      if helper.key != nil { accessRows }
      emailRow
      if parent { manage }
    })
    .nessieConfirm(
      familyText("helpers.remove.title", ["name": helper.name]), isPresented: $confirmRemove,
      message: familyText("helpers.remove.body", ["name": helper.name]),
      confirmTitle: familyText("helpers.remove.confirm"), cancelTitle: familyText("helpers.remove.cancel")
    ) { Task { await remove() } }
    .task { await load() }
  }

  @ViewBuilder private var accessRows: some View {
    switch access {
    case .loading: NessieSkeleton(.list, count: 2)
    case .failed(let message): Text(message).nessieText(.footnote, .inkMuted).nessiePageMargin()
    case .loaded(let rows):
      if !rows.isEmpty {
        NessieSection(familyText("helpers.access.cardHeading", ["name": helper.name])) {
          ForEach(rows, id: \.self) { row in accessRow(row) }
        }
      }
    }
  }

  @ViewBuilder private func accessRow(_ row: ChatValue) -> some View {
    let kind = row["access"].text
    let label = FamilyHelpers.accessLine(kind)
    if row["canAct"].yes {
      NessieSwitchRow(
        label, detail: familyText(row["done"].yes ? "helpers.access.allowed" : "helpers.access.notAllowed"),
        isOn: Binding(get: { row["done"].yes }, set: { allow(kind, $0) }), isBusy: busy.contains(kind))
    } else {
      NessieListRow(
        label, subtitle: familyText(row["done"].yes ? "helpers.access.allowed" : "helpers.access.askParent"),
        leading: .icon(row["done"].yes ? .check : .lock, tone: .neutral), titleLines: 3)
    }
  }

  /// Shown when the helper can email its finds, or already does.
  @ViewBuilder private var emailRow: some View {
    if let emails, emails["unavailable"].isNull || emails["subscribed"].yes {
      NessieSection {
        NessieSwitchRow(
          familyText("helpers.emails.label", ["name": helper.name]),
          detail: emails["subscribed"].yes
            ? familyText("helpers.emails.on") : familyText("helpers.emails.off", ["name": helper.name]),
          icon: .mail, isOn: Binding(get: { emails["subscribed"].yes }, set: { subscribe($0) }),
          isBusy: busy.contains("emails"))
      }
    }
  }

  @ViewBuilder private var manage: some View {
    NessieSection {
      NessieFormField(familyText("helpers.rename.label")) {
        NessieTextField(helper.name, text: $name)
      }
      .nessiePageMargin()
      NessieButton(
        familyText(saving ? "helpers.rename.saving" : "helpers.rename.save"), variant: .secondary, isLoading: saving
      ) { Task { await rename() } }
      .disabled(saving || newName.isEmpty || newName == helper.name)
      .nessiePageMargin()
    }
    NessieButton(
      familyText("helpers.card.removeNamed", ["name": helper.name]), icon: .trash, variant: .plain,
      destructive: true
    ) { confirmRemove = true }
    .nessiePageMargin()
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
    refusal = nil
    defer { saving = false }
    do {
      try await api.get("/api/v1/agents/" + agent, "PUT", ["name": newName])
      guard api.isActive else { return }
      changed = true
      close(true)
    } catch {
      guard api.isActive else { return }
      refusal = familyText("helpers.rename.failed")
    }
  }

  @MainActor private func remove() async {
    do {
      try await api.page("/api/v1/agents/" + agent + "?deleteDocuments=true", "DELETE")
      guard api.isActive else { return }
      close(true)
    } catch {
      guard api.isActive else { return }
      refusal = familyText("helpers.remove.failed", ["name": helper.name])
    }
  }

  @MainActor private func readAccess() async {
    do {
      let setup = try await api.get("/api/v1/agents/recruits/agents/" + agent + "/setup")
      guard api.isActive else { return }
      access = .loaded(setup["items"].items.filter { $0["kind"].text == "access" })
    } catch {
      guard api.isActive else { return }
      if case .loaded = access { return }
      access = .failed(familyText("helpers.access.error"))
    }
  }

  @MainActor private func load() async {
    name = helper.name
    async let finds = try? api.get("/api/v1/comms/agents/" + agent + "/email-subscription")
    if helper.key != nil { await readAccess() }
    let answer = await finds
    guard api.isActive else { return }
    emails = answer
  }
}
