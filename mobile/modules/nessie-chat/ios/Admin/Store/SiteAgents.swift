import NessieUI
import SwiftUI

private let siteAgentsPath = "/api/v1/comms/site-agents"

/// Why site agents cannot be managed here: not an administrator, or no team chosen.
private struct SiteAgentsDenied: View {
  let admin: Bool

  var body: some View {
    NessieEmptyState(
      admin ? adminText("siteAgents.chooseTeamTitle") : adminText("siteAgents.adminOnlyTitle"),
      message: admin ? adminText("siteAgents.chooseTeam") : adminText("siteAgents.adminOnly")
    ) {}
  }
}

/// `/admin/site-agents`: every site with its own agent.
struct SiteAgentsScreen: View {
  let session: AdminSession
  @State private var revision = 0

  private var allowed: Bool { session.viewer.isOwnerOrAdmin && !session.viewer.teamID.isEmpty }

  var body: some View {
    AdminScreen(title: adminText("agents.list.title"), path: session.route.path, onRefresh: refresh) {
      StoreHomeTabs(session: session, selected: "/admin/site-agents")
      if !allowed {
        SiteAgentsDenied(admin: session.viewer.isOwnerOrAdmin)
      } else {
        StoreNote(adminText("siteAgents.intro"))
        StoreBlock {
          NessieButton(adminText("siteAgents.add"), icon: .plus, variant: .primary, fullWidth: true) {
            session.open("/admin/site-agents/new")
          }
        }
        list
      }
    }
  }

  private var refresh: @Sendable () async -> Void {
    { @MainActor in revision += 1 }
  }

  private var list: some View {
    StoreLoad(
      key: String(revision), load: { try await session.get(siteAgentsPath) },
      failure: { _ in adminText("siteAgents.loadError") }
    ) { data in
      if data.items.isEmpty {
        NessieEmptyState(adminText("siteAgents.emptyTitle"), message: adminText("siteAgents.empty")) {}
      } else {
        NessieSection {
          ForEach(data.items, id: \.id) { row in
            NessieListRow(
              row["name"].text, subtitle: row["frontendOrigin"].text,
              meta: adminText("siteAgents.draftStatus"), leading: .icon(.bot), accessory: .chevron,
              action: { session.open("/admin/site-agents/" + adminSegment(row.id)) })
          }
        }
      }
    }
  }
}

/// The four things a person says about a site.
private struct SiteAgentDraft {
  var name = ""
  var origin = ""
  var instructions = ""
  var enabled = false

  init() {}

  init(_ row: ChatValue) {
    name = row["name"].text
    origin = row["frontendOrigin"].text
    instructions = row["instructions"].text
    enabled = row["conversationEnabled"].yes
  }

  var nameError: String? {
    StoreText.trimmed(name).isEmpty ? adminText("siteAgents.requiredField") : nil
  }

  var originError: String? {
    let value = StoreText.trimmed(origin)
    if value.isEmpty { return adminText("siteAgents.requiredField") }
    guard let url = URL(string: value), let scheme = url.scheme?.lowercased(),
          scheme == "http" || scheme == "https", url.host?.isEmpty == false
    else { return adminText("siteAgents.invalidSite") }
    return nil
  }

  var body: [String: Any] {
    [
      "name": name, "frontendOrigin": origin, "instructions": instructions, "conversationEnabled": enabled
    ]
  }
}

private struct SiteAgentFields: View {
  @Binding var draft: SiteAgentDraft
  let checked: Bool

  var body: some View {
    StoreBlock {
      NessieFormField(
        adminText("siteAgents.name"), isRequired: true, error: checked ? draft.nameError : nil
      ) {
        NessieTextField(
          adminText("siteAgents.name"), text: $draft.name, hasError: checked && draft.nameError != nil)
      }
      NessieFormField(
        adminText("siteAgents.site"), isRequired: true, help: adminText("siteAgents.siteHelp"),
        error: checked ? draft.originError : nil
      ) {
        NessieTextField(
          "https://example.com", text: $draft.origin, hasError: checked && draft.originError != nil)
      }
    }
    NessieSection {
      NessieSwitchRow(
        adminText("siteAgents.conversationEnabled"), detail: adminText("siteAgents.conversationHelp"),
        isOn: $draft.enabled)
    }
    StoreBlock {
      NessieFormField(
        adminText("siteAgents.instructions"), help: adminText("siteAgents.instructionsHelp")
      ) {
        NessieTextArea(adminText("siteAgents.instructions"), text: $draft.instructions, maxLines: 16)
      }
    }
  }
}

/// `/admin/site-agents/new`.
struct NewSiteAgentScreen: View {
  let session: AdminSession
  @State private var id = UUID().uuidString.lowercased()
  @State private var draft = SiteAgentDraft()
  @State private var checked = false
  @State private var saving = false
  @State private var error: String?

  var body: some View {
    AdminScreen(title: adminText("siteAgents.newTitle"), path: session.route.path) {
      if !session.viewer.isOwnerOrAdmin || session.viewer.teamID.isEmpty {
        SiteAgentsDenied(admin: session.viewer.isOwnerOrAdmin)
      } else {
        StoreNote(adminText("siteAgents.createIntro"))
        SiteAgentFields(draft: $draft, checked: checked)
        StoreBlock {
          if let error { NessieNotice(error, tone: .danger) {} }
          NessieButton(
            saving ? adminText("siteAgents.saving") : adminText("siteAgents.saveSetup"), variant: .primary,
            fullWidth: true, isLoading: saving
          ) {
            Task { await create() }
          }
          .disabled(saving)
          NessieButton(adminText("siteAgents.cancel"), variant: .plain, fullWidth: true) {
            session.open("/admin/site-agents")
          }
          .disabled(saving)
        }
      }
    }
  }

  @MainActor private func create() async {
    checked = true
    guard !saving, draft.nameError == nil, draft.originError == nil else { return }
    saving = true
    error = nil
    defer { saving = false }
    var body = draft.body
    body["id"] = id
    do {
      let saved = try await session.post(siteAgentsPath, body)
      session.open("/admin/site-agents/" + adminSegment(saved.id.isEmpty ? id : saved.id))
    } catch {
      self.error = StoreText.said(error, adminText("siteAgents.saveError"))
    }
  }
}

/// `/admin/site-agents/:installationId`.
struct SiteAgentScreen: View {
  let session: AdminSession
  let installationID: String
  @State private var row: ChatValue?
  @State private var draft = SiteAgentDraft()
  @State private var checked = false
  @State private var saving = false
  @State private var saved = false
  @State private var error: String?
  @State private var failure: String?
  @State private var confirming = false
  @State private var deleting = false
  @State private var attempt = 0

  private var path: String { siteAgentsPath + "/" + adminSegment(installationID) }
  private var allowed: Bool { session.viewer.isOwnerOrAdmin && !session.viewer.teamID.isEmpty }

  var body: some View {
    AdminScreen(title: row?["name"].text ?? adminText("siteAgents.detailTitle"), path: session.route.path) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if !allowed {
          SiteAgentsDenied(admin: session.viewer.isOwnerOrAdmin)
        } else if let row {
          content(row)
        } else if let failure {
          NessieErrorState(failure, retry: { attempt += 1 })
        } else {
          NessieSpinner()
        }
      }
      .task(id: attempt) { if allowed { await read() } }
    }
    .nessieConfirm(
      adminText("siteAgents.deleteTitle", ["name": row?["name"].text ?? ""]), isPresented: $confirming,
      message: adminText("siteAgents.deleteBody"), confirmTitle: adminText("siteAgents.delete"),
      cancelTitle: adminText("siteAgents.cancel")
    ) {
      Task { await delete() }
    }
  }

  @ViewBuilder private func content(_ row: ChatValue) -> some View {
    StoreNote(adminText("siteAgents.draftExplanation"))
    if row["conversationEnabled"].yes {
      NessieSection {
        NessieListRow(
          adminText("siteAgents.openAgent"), leading: .icon(.bot), accessory: .chevron,
          action: { session.open("/admin/agents/" + adminSegment(row["agentId"].text)) })
      }
    }
    install(row)
    NessieSectionHeader(adminText("siteAgents.setupTitle"))
    SiteAgentFields(draft: $draft, checked: checked)
    StoreBlock {
      if let error { NessieNotice(error, tone: .danger) {} }
      if saved { NessieNotice(adminText("siteAgents.saved"), tone: .success) {} }
      NessieButton(
        saving ? adminText("siteAgents.saving") : adminText("siteAgents.save"), variant: .primary, fullWidth: true,
        isLoading: saving
      ) {
        Task { await save() }
      }
      .disabled(saving || deleting)
      NessieButton(
        adminText("siteAgents.delete"), variant: .secondary, destructive: true, fullWidth: true,
        isLoading: deleting
      ) {
        confirming = true
      }
      .disabled(saving || deleting)
    }
    SiteAgentHostIdentity(session: session, path: path + "/host-identity")
  }

  @ViewBuilder private func install(_ row: ChatValue) -> some View {
    let script = row["scriptUrl"].text
    if !script.isEmpty {
      NessieSectionHeader(adminText("siteAgents.installTitle"))
      StoreNote(adminText("siteAgents.installHelp", ["origin": row["frontendOrigin"].text]))
      StoreCodeText(text: snippet(script, row["publicId"].text))
      StoreNote(adminText("siteAgents.installBilling"))
    }
  }

  private func snippet(_ script: String, _ publicID: String) -> String {
    "<script src=\"\(attribute(script))\" data-installation=\"\(attribute(publicID))\" defer></script>"
  }

  private func attribute(_ value: String) -> String {
    value.replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "\"", with: "&quot;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
      .replacingOccurrences(of: "'", with: "&#39;")
  }

  @MainActor private func read() async {
    do {
      let answer = try await session.get(path)
      try Task.checkCancellation()
      row = answer
      draft = SiteAgentDraft(answer)
      failure = nil
    } catch {
      guard !Task.isCancelled else { return }
      failure = adminText("siteAgents.loadError")
    }
  }

  @MainActor private func save() async {
    checked = true
    saved = false
    guard !saving, draft.nameError == nil, draft.originError == nil else { return }
    saving = true
    error = nil
    defer { saving = false }
    do {
      try await session.patch(path, draft.body)
      saved = true
      await read()
    } catch {
      self.error = StoreText.said(error, adminText("siteAgents.saveError"))
    }
  }

  @MainActor private func delete() async {
    guard !deleting else { return }
    deleting = true
    error = nil
    defer { deleting = false }
    do {
      try await session.delete(path, ["delete": true])
      session.open("/admin/site-agents")
    } catch {
      self.error = adminText("siteAgents.deleteError")
    }
  }
}
