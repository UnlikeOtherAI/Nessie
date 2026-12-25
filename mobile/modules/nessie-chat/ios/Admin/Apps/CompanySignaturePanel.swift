import NessieUI
import SwiftUI

/// The company signature and the named ones beside it, for the organisation and the team.
struct CompanySignaturePanel: View {
  let session: AdminSession

  @State private var overview: ChatValue?
  @State private var catalog: ChatValue = .null
  @State private var failed = false
  @State private var active = ""
  @State private var removing = false
  @State private var turn = 0
  @StateObject private var write = AppsWrite()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      LoadStandIn()
      if failed {
        NessieErrorState(adminText("emailSignatures.panel.loadError"), layout: .inline) { turn += 1 }
      } else if let overview {
        library(overview)
      } else {
        NessieSpinner(adminText("emailSignatures.panel.loading"))
      }
    }
    .task(id: turn) { await load() }
  }

  private func load() async {
    failed = false
    do {
      let next = try await session.get("/api/v1/comms/email-signature")
      let library = try await session.get("/api/v1/comms/email-signature/catalog")
      if Task.isCancelled { return }
      catalog = library
      overview = next
    } catch is CancellationError {
      return
    } catch {
      failed = true
    }
  }

  private var templates: [ChatValue] { catalog["templates"].items }
  private var template: ChatValue? { templates.first { $0.id == active } }

  private var targetScope: String? {
    if active == "organization" || active == "team" { return active }
    return template?["scope"].appsText
  }

  private var canManage: Bool {
    targetScope == "team" ? catalog["canManageTeam"].yes : catalog["canManageOrganization"].yes
  }

  private var choices: [NessieOption<String>] {
    var options = [NessieOption("", adminText("emailSignatures.library.default"))]
    for scope in ["organization", "team"] {
      let prefix = (scope == "team"
        ? adminText("emailSignatures.library.team")
        : adminText("emailSignatures.library.organization")) + " · "
      options += templates.filter { $0["scope"].text == scope }.map {
        NessieOption($0.id, prefix + $0["name"].text)
      }
      let allowed = scope == "team" ? catalog["canManageTeam"].yes : catalog["canManageOrganization"].yes
      if allowed {
        options.append(NessieOption(scope, prefix + adminText("emailSignatures.library.add")))
      }
    }
    return options
  }

  @ViewBuilder private func library(_ overview: ChatValue) -> some View {
    let title = adminText("emailSignatures.library.title")
    NessieFormField(title) {
      NessieSelect(title, selection: $active, options: choices)
    }
    .nessiePageMargin()
    AppsFailure(message: write.failure)
    if template != nil && canManage {
      AppsAction(
        title: adminText("emailSignatures.library.delete"), destructive: true, disabled: write.busy
      ) { removing = true }
      .nessieConfirm(
        adminText("emailSignatures.library.deleteTitle", ["name": template?["name"].text ?? ""]),
        isPresented: $removing, message: adminText("emailSignatures.library.deleteBody"),
        confirmTitle: adminText("emailSignatures.library.delete"),
        cancelTitle: adminText("emailSignatures.fields.removeCancel")
      ) { remove() }
    }
    CompanySignatureEditor(
      session: session, overview: overview, template: template, scope: targetScope, canManage: canManage
    ) { savedID in
      if let savedID { active = savedID }
      turn += 1
    }
    .id("\(active)-\(template?["updatedAt"].text ?? "")-\(overview["template"]["updatedAt"].text)")
    if targetScope == nil && canManage {
      SignatureFieldsBlock(session: session, fields: overview["fields"].items) { turn += 1 }
    }
  }

  private func remove() {
    guard let id = template?.id else { return }
    write.run(session, fallback: adminText("emailSignatures.library.deleteError")) {
      try await session.delete("/api/v1/comms/email-signature/templates/\(adminSegment(id))")
      active = ""
      turn += 1
    }
  }
}
