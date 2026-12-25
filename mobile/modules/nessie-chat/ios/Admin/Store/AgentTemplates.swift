import NessieUI
import SwiftUI

/// `/admin/advanced/agent-templates`: the agents Nessie offers every team.
struct AgentTemplatesScreen: View {
  let session: AdminSession
  @State private var uploading = false
  @State private var creating = false
  @State private var keys: [String]?
  @State private var revision = 0

  var body: some View {
    AdminScreen(title: adminText("agentStore.templates.title"), path: session.route.path, onRefresh: refresh) {
      StoreNote(adminText("agentStore.templates.description"))
      StoreBlock {
        NessieButton(
          adminText("agentStore.templates.upload"), icon: .upload, variant: .primary, fullWidth: true
        ) {
          uploading = true
        }
        NessieButton(adminText("agentStore.templates.new"), icon: .plus, fullWidth: true) { creating = true }
          .disabled(keys == nil)
      }
      list
    }
    .nessieSheet(adminText("agentStore.templates.uploadDialog.title"), isPresented: $uploading, size: .large) {
      AgentTemplateUploadSheet(session: session) { key in
        uploading = false
        session.open(TemplatePackage.templatePath(key) + "?tab=check")
      }
    }
    .nessieSheet(adminText("agentStore.templates.newDialog.title"), isPresented: $creating, size: .large) {
      AgentTemplateNewForm(session: session, keys: keys ?? []) { creating = false }
    }
  }

  private var refresh: @Sendable () async -> Void {
    { @MainActor in revision += 1 }
  }

  private var list: some View {
    StoreLoad(
      key: String(revision),
      load: {
        let data = try await session.get(StoreText.templates)
        await MainActor.run { keys = data["templates"].items.map { $0["key"].text } }
        return data
      },
      failure: { _ in adminText("agentStore.templates.loadError") }
    ) { data in
      let rows = data["templates"].items
      if rows.isEmpty {
        NessieEmptyState(adminText("agentStore.templates.empty")) {}
      } else {
        NessieSection {
          ForEach(rows, id: \.self) { row in entry(row) }
        }
      }
    }
  }

  private func entry(_ row: ChatValue) -> some View {
    let count = row["agentCount"].count
    let state = TemplatePackage.stateKey(live: row["live"].text, unpublished: row["hasUnpublishedChanges"].yes)
    let facts = StoreText.joined([
      adminText("agentStore.templates.placementShort." + row["placement"].text),
      row["interface"].text == "family" ? adminText("agentStore.templates.familyTeams") : "",
      adminText("agentStore.templates.state." + state)
    ])
    let detail = StoreText.joined(
      [count > 1 ? storeComesWith(count - 1) : "", row["summary"].text, facts], "\n")
    return NessieListRow(
      row["name"].text, subtitle: detail,
      leading: .avatar(NessieAvatar(name: row["name"].text, shape: .tile)), accessory: .chevron,
      subtitleLines: 8, action: { session.open(TemplatePackage.templatePath(row["key"].text)) })
  }
}

/// Start a template with its lead agent; its sub-agents are added on the next page.
private struct AgentTemplateNewForm: View {
  let session: AdminSession
  let keys: [String]
  let close: () -> Void
  @State private var name = ""
  @State private var role = ""
  @State private var placement = "store"
  @State private var summary = ""
  @State private var instructions = ""
  @State private var checked = false
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    StoreNote(adminText("agentStore.templates.newDialog.intro"))
    StoreBlock {
      field(adminText("agentStore.templates.agent.name"), $name)
      field(
        adminText("agentStore.templates.agent.role"), $role,
        help: adminText("agentStore.templates.agent.roleHelp"))
      NessieFormField(adminText("agentStore.templates.listing.placement")) {
        NessieSelect(
          adminText("agentStore.templates.listing.placement"), selection: $placement,
          options: [
            NessieOption("store", adminText("agentStore.templates.placement.store")),
            NessieOption("sub_agent", adminText("agentStore.templates.placement.sub_agent"))
          ])
      }
      area(
        adminText("agentStore.templates.listing.summary"), $summary,
        help: adminText("agentStore.templates.listing.summaryHelp"))
      area(
        adminText("agentStore.templates.agent.instructions"), $instructions,
        help: adminText("agentStore.templates.agent.instructionsHelp"))
      if let error { NessieNotice(error, tone: .danger) {} }
      NessieButton(
        saving ? adminText("agentStore.templates.saving") : adminText("agentStore.templates.newDialog.create"),
        variant: .primary, fullWidth: true, isLoading: saving
      ) {
        Task { await create() }
      }
      .disabled(saving)
      NessieButton(adminText("agentStore.templates.cancel"), variant: .plain, fullWidth: true, action: close)
        .disabled(saving)
    }
  }

  private func missing(_ value: String) -> String? {
    checked && StoreText.trimmed(value).isEmpty ? adminText("agentStore.templates.required") : nil
  }

  private func field(_ label: String, _ text: Binding<String>, help: String? = nil) -> some View {
    NessieFormField(label, isRequired: true, help: help, error: missing(text.wrappedValue)) {
      NessieTextField(label, text: text, hasError: missing(text.wrappedValue) != nil)
    }
  }

  private func area(_ label: String, _ text: Binding<String>, help: String) -> some View {
    NessieFormField(label, isRequired: true, help: help, error: missing(text.wrappedValue)) {
      NessieTextArea(label, text: text, maxLines: 14, hasError: missing(text.wrappedValue) != nil)
    }
  }

  @MainActor private func create() async {
    checked = true
    let values = [name, role, summary, instructions]
    guard !saving, values.allSatisfy({ !StoreText.trimmed($0).isEmpty }) else { return }
    saving = true
    error = nil
    defer { saving = false }
    let key = TemplatePackage.slug(name, taken: Set(keys), limit: 40)
    let package = TemplatePackage.starting(
      key: key, placement: placement, name: name, role: role, summary: summary, instructions: instructions)
    do {
      let detail = try await session.put(
        StoreText.templates + "/" + adminSegment(key), ["package": package, "revision": 0])
      close()
      let saved = detail["key"].text
      session.open(TemplatePackage.templatePath(saved.isEmpty ? key : saved))
    } catch {
      self.error = TemplatePackage.problems(error, adminText("agentStore.templates.saveFailed"))
    }
  }
}
