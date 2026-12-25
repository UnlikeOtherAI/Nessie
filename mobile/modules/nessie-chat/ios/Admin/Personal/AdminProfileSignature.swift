import NessieUI
import SwiftUI

/// The signature the person's mail goes out with: which one, the answers it asks of them, and how it reads.
struct AdminProfileSignature: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "signature-\(runner.version)", failure: adminText("emailSignatures.details.loadError"), load: read
      ) { data in
        section(data["overview"], data["catalog"])
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func read() async throws -> ChatValue {
    let overview = try await session.get(adminSignaturePath)
    let catalog = try await session.get(adminSignaturePath + "/catalog")
    return .object(["overview": overview, "catalog": catalog])
  }

  private func named(_ catalog: ChatValue) -> ChatValue {
    let chosen = catalog["signatureId"].text
    return catalog["templates"].items.first { $0.id == chosen } ?? .null
  }

  @ViewBuilder private func section(_ overview: ChatValue, _ catalog: ChatValue) -> some View {
    let chosen = named(catalog)
    let template = chosen == .null ? overview["template"] : chosen
    let ready = template != .null && adminSignatureConfigured(template)
    let manage = catalog["canManageTeam"].yes || catalog["canManageOrganization"].yes
    let choose = catalog["canChoose"].yes && !catalog["templates"].items.isEmpty
    if ready || choose || manage {
      let fields = overview["fields"].items
      NessieSectionHeader(adminText("emailSignatures.mine.title"))
      if ready && !fields.isEmpty { AdminPersonalHint(text: adminText("emailSignatures.mine.description")) }
      if choose { choice(catalog) }
      if ready && !fields.isEmpty {
        AdminSignatureDetails(session: session, userID: session.viewer.userID, fields: fields)
      }
      if ready {
        NessieSectionHeader(adminText("emailSignatures.mine.previewTitle"))
        AdminSignaturePreview(template: template)
      }
      if manage {
        NessieButtonRow {
          NessieButton(adminText("emailSignatures.library.manage")) {
            session.open("/admin/email-addresses?tab=signature")
          }
        }
        .nessiePageMargin()
      }
    }
  }

  private func choice(_ catalog: ChatValue) -> some View {
    let templates = catalog["templates"].items
    let current = catalog["signatureId"].text
    var options = [NessieOption("default", adminText("emailSignatures.library.default"))]
    options += templates.map { NessieOption($0.id, scopeName($0["scope"].text) + " · " + $0["name"].text) }
    return NessieFormField(adminText("emailSignatures.library.myChoice")) {
      NessieSelect(
        adminText("emailSignatures.library.myChoice"),
        selection: Binding<String>(get: { current.isEmpty ? "default" : current }, set: { choose($0) }),
        options: options)
    }
    .nessiePageMargin()
  }

  private func scopeName(_ scope: String) -> String {
    scope == "team" ? adminText("emailSignatures.library.team") : adminText("emailSignatures.library.organization")
  }

  private func choose(_ id: String) {
    runner.run("choose", failure: adminText("emailSignatures.library.choiceError")) {
      try await session.put(
        adminSignaturePath + "/choice", ["signatureId": adminPersonalValue(id == "default" ? nil : id)])
    }
  }
}
