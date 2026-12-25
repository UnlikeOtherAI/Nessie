import NessieUI
import SwiftUI

/// The organisation's phone numbers, its applications for more, and who called.
struct OrgPhoneNumbers: View {
  let session: AdminSession
  @State private var tab: String

  init(session: AdminSession) {
    self.session = session
    let asked = session.query["tab"] ?? ""
    _tab = State(initialValue: ["applications", "calls"].contains(asked) ? asked : "numbers")
  }

  var body: some View {
    OrgScreen(session: session, title: adminText("sms.phoneNumbers")) {
      if session.viewer.isOwnerOrAdmin {
        OrgPhonesConfigured(session: session, team: false) {
          NessieTabStrip(
            selection: $tab,
            tabs: [
              NessieTab("numbers", adminText("sms.numbers")),
              NessieTab("applications", adminText("sms.applications")),
              NessieTab("calls", adminText("sms.calls")),
            ])
          if ["recurring_addon_success", "recurring_addon_cancel"].contains(session.query["uoa_billing"] ?? "") {
            OrgPhoneDirectory(session: session) { OrgPhoneCheckoutReturn(desk: $0) }
          }
          if tab == "calls" {
            OrgCallUsage(session: session)
          } else {
            OrgPhoneDirectory(session: session) { desk in
              OrgButton(title: adminText("sms.addNumber"), primary: true) {
                session.open("/admin/phone-numbers/new")
              }
              if tab == "numbers" {
                OrgPhoneList(session: session, numbers: desk.numbers.filter(OrgPhones.isListed))
              } else {
                OrgPhoneApplications(desk: desk)
              }
            }
          }
        }
      } else {
        NessieEmptyState(adminText("sms.adminRequired"), icon: .lock)
      }
    }
  }
}

/// Back from a number's checkout, paid or not: its payment continues where it was left.
private struct OrgPhoneCheckoutReturn: View {
  let desk: OrgPhoneDesk

  var body: some View {
    LoadStandIn().task {
      let held = desk.numbers.filter {
        $0["status"].text == "setup" && $0["operation"]["kind"].text == "acquire"
          && $0["operation"]["state"].text == "awaiting_payment"
      }
      guard let first = held.first, !first["applicationId"].text.isEmpty else { return }
      let together = held.filter { $0["applicationId"] == first["applicationId"] }.map { $0["operation"].id }
      desk.session.open(
        OrgPhones.wizard(
          .object(["id": first["applicationId"], "country": first["country"]]), step: "chooseNumber",
          operations: together))
    }
  }
}

private struct OrgPhoneList: View {
  let session: AdminSession
  let numbers: [ChatValue]

  var body: some View {
    if numbers.isEmpty {
      NessieEmptyState(adminText("sms.noNumbers"), icon: .phone)
    } else {
      NessieSection {
        ForEach(numbers, id: \.id) { number in
          let raw = number["number"].text
          let team = number["teamName"].text
          let parts = [
            number["name"].text == raw ? "" : raw, OrgPhones.country(number["country"].text),
            number["businessName"].text, team.isEmpty ? adminText("sms.unassigned") : team, OrgPhones.owner(number),
          ]
          NessieListRow(
            number["name"].text, subtitle: parts.filter { !$0.isEmpty }.joined(separator: " · "),
            meta: OrgPhones.status(number["status"].text), leading: .icon(.phone), accessory: .chevron,
            subtitleLines: 3
          ) { session.open("/admin/phone-numbers/" + adminSegment(number.id)) }
        }
      }
    }
  }
}

private struct OrgPhoneApplications: View {
  let desk: OrgPhoneDesk
  @State private var cancelling: ChatValue?
  @StateObject private var action = OrgAction()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      OrgProblem(action: action)
      if desk.applications.isEmpty {
        NessieEmptyState(adminText("sms.noApplications"), icon: .file)
      } else {
        NessieSection {
          ForEach(desk.applications, id: \.id) { application in
            HStack(spacing: 0) {
              row(application)
              if OrgPhones.isCancellable(application) {
                NessieMoreButton(items: [
                  NessieMenuItem(adminText("sms.cancelApplication"), icon: .trash, destructive: true) {
                    cancelling = application
                  },
                ])
                .disabled(action.busy)
              }
            }
          }
        }
      }
    }
    .orgCancelApplication($cancelling, desk: desk, action: action)
  }

  private func row(_ application: ChatValue) -> some View {
    let business = desk.business(application["businessId"].text)?["name"].text ?? ""
    return NessieListRow(
      OrgPhones.country(application["country"].text) + " · " + OrgPhones.rental(application["numberType"].text),
      subtitle: business.isEmpty ? adminText("sms.businessDetailsNeeded") : business,
      meta: OrgPhones.status(application["status"].text), accessory: .chevron
    ) { desk.session.open("/admin/phone-numbers/applications/" + adminSegment(application.id)) }
  }
}

extension View {
  /// Asks before an application is cancelled, then cancels it. A refusal is left on `action`.
  func orgCancelApplication(_ application: Binding<ChatValue?>, desk: OrgPhoneDesk, action: OrgAction) -> some View {
    let chosen = application.wrappedValue
    let reviewing = ["pending", "reviewing", "provisional"].contains(chosen?["status"].text ?? "")
    return nessieConfirm(
      adminText("sms.cancelApplication"), isPresented: .orgPresent(application),
      message: reviewing ? adminText("sms.cancelApplicationReviewing") : adminText("sms.cancelApplicationConfirm"),
      confirmTitle: adminText("sms.cancelApplication"), cancelTitle: adminText("sms.keepApplication")
    ) {
      guard let chosen else { return }
      action.run("cancel", message: { cancelRefusal(desk.session, $0) }) {
        try await desk.act(
          "applications/" + adminSegment(chosen.id) + "/cancel", ["revision": chosen["revision"].count])
      }
    }
  }
}

private func cancelRefusal(_ session: AdminSession, _ error: Error) -> String {
  switch (error as? ChatFailure)?.code {
  case "APPLICATION_IN_USE": return adminText("sms.cancelApplicationInUse")
  case "APPLICATION_OPERATION_PENDING": return adminText("sms.cancelApplicationPending")
  default: return OrgPhones.message(session, error)
  }
}
