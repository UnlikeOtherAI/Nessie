import NessieUI
import SwiftUI

/// The team's own web address.
struct OrgEnterprise: View {
  static let path = "/api/v1/identity/team/custom-domain"
  let session: AdminSession

  var body: some View {
    OrgScreen(session: session, title: adminText("settings.enterprise.title")) {
      OrgGate(session: session) { _, _ in
        OrgLoaded(
          session: session, path: Self.path, failure: adminText("settings.enterprise.retry"),
          refusal: {
            $0.code == "CUSTOM_DOMAINS_UNAVAILABLE" ? adminText("settings.enterprise.unavailable") : nil
          }
        ) { answer, reload in
          OrgDomain(session: session, settings: answer["data"], reload: reload)
        }
      }
    }
  }
}

private struct OrgDomain: View {
  let session: AdminSession
  let settings: ChatValue
  let reload: () -> Void
  @StateObject private var action = OrgAction()
  @State private var checked: ChatValue = .null
  @State private var editing = false
  @State private var invalid = false
  @State private var hostname = ""
  @State private var removing = false

  private var domain: ChatValue { settings["domain"] }
  private var saved: String { domain["hostname"].text }

  var body: some View {
    NessieSection(
      footer: adminText("settings.enterprise.original", ["url": settings["canonical"].text])
    ) {
      NessieListRow(
        adminText("settings.enterprise.domain"), subtitle: saved.isEmpty ? nil : saved, leading: .icon(.globe),
        accessory: .chevron
      ) {
        guard !action.busy else { return }
        action.reset()
        invalid = false
        hostname = saved
        editing = true
      }
    }
    .nessieSheet(
      adminText("settings.enterprise.domain"), isPresented: $editing,
      confirm: NessieSheetAction(
        adminText("settings.enterprise.save"), isLoading: action.running == "save", action: save)
    ) {
      OrgField(
        label: adminText("settings.enterprise.domain"), text: $hostname, required: true,
        error: invalid ? adminText("settings.enterprise.invalid") : nil, limit: 254)
      OrgProblem(action: action)
    }
    if !saved.isEmpty { records }
    if !editing { OrgProblem(action: action) }
  }

  @ViewBuilder private var records: some View {
    OrgNote(adminText("settings.enterprise.records"))
    OrgCode(label: "CNAME · " + saved, value: settings["target"].text)
    OrgCode(label: "TXT · _nessie." + saved, value: domain["challenge"].text)
    Text(adminText("settings.enterprise.propagation")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    if checked["hostname"].text == saved {
      if checked["routing"].yes && checked["ownership"].yes {
        OrgNote(adminText("settings.enterprise.ok"), tone: .success)
      }
      if !checked["routing"].yes { OrgNote(adminText("settings.enterprise.fixRoute"), tone: .warning) }
      if !checked["ownership"].yes { OrgNote(adminText("settings.enterprise.fixProof"), tone: .warning) }
    }
    if !domain["activeHostname"].text.isEmpty {
      OrgNote(
        adminText("settings.enterprise.connected", ["hostname": domain["activeHostname"].text]), tone: .success)
    }
    OrgButton(
      title: action.running == "test"
        ? adminText("settings.enterprise.testing") : adminText("settings.enterprise.test"),
      primary: true, loading: action.running == "test", disabled: action.busy
    ) {
      action.run("test", message: message) {
        checked = try await session.post(OrgEnterprise.path + "/test")
        reload()
      }
    }
    OrgButton(
      title: adminText("settings.enterprise.remove"), destructive: true, loading: action.running == "remove",
      disabled: action.busy
    ) { removing = true }
    .nessieConfirm(
      adminText("settings.enterprise.remove"), isPresented: $removing, message: saved,
      confirmTitle: adminText("settings.enterprise.remove"), cancelTitle: adminText("common.cancel")
    ) {
      action.run("remove", message: message) {
        try await session.delete(OrgEnterprise.path)
        checked = .null
        reload()
      }
    }
  }

  private func save() {
    let next = hostname.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    invalid = next.isEmpty
    guard !next.isEmpty else { return }
    guard next != saved else {
      editing = false
      return
    }
    action.run(message: message) {
      try await session.put(OrgEnterprise.path, ["hostname": next])
      checked = .null
      editing = false
      reload()
    }
  }

  private func message(_ error: Error) -> String {
    switch (error as? ChatFailure)?.code {
    case "INVALID_HOSTNAME": return adminText("settings.enterprise.invalid")
    case "DOMAIN_IN_USE": return adminText("settings.enterprise.inUse")
    case "CUSTOM_DOMAINS_UNAVAILABLE": return adminText("settings.enterprise.unavailable")
    default: return session.errorMessage(error, fallback: adminText("settings.enterprise.retry"))
    }
  }
}
