import NessieUI
import SwiftUI

/// Adding a team address: connect the mailbox, choose its agents, then offer it to Clients.
struct NewEmailPage: View {
  let session: AdminSession

  @State private var mailbox: ChatValue?
  @State private var offersClients = false
  @StateObject private var write = AppsWrite()

  private var clientsOnly: Bool { session.query["clients"] == "1" }
  private var teamID: String { session.viewer.teamID }
  private var allowed: Bool { !teamID.isEmpty && (session.viewer.isOwnerOrAdmin || clientsOnly) }

  private var title: String {
    guard allowed, mailbox != nil else { return adminText("settingsConnections.emailAddresses.title") }
    return offersClients || clientsOnly
      ? adminText("settingsConnections.emailAddresses.wizard.clientsTitle")
      : adminText("settingsConnections.emailAddresses.wizard.agentsTitle")
  }

  var body: some View {
    AdminScreen(title: title) {
      if !allowed {
        NessieEmptyState(
          session.viewer.isOwnerOrAdmin
            ? adminText("settingsConnections.emailAddresses.chooseTeam")
            : adminText("settingsConnections.emailAddresses.adminRequired"),
          icon: .mail)
      } else if let mailbox {
        if offersClients || clientsOnly {
          clients(mailbox)
        } else {
          agents(mailbox)
        }
      } else {
        ConnectMailboxFlow(
          session: session, scope: "team", teamID: teamID, clientsOnly: clientsOnly,
          onCancel: { if mailbox == nil { session.back() } },
          onConnected: { mailbox = $0 })
      }
    }
  }

  @ViewBuilder private func agents(_ mailbox: ChatValue) -> some View {
    AppsProse(
      text: adminText(
        "settingsConnections.emailAddresses.wizard.agentsLead", ["address": mailbox["address"].text]),
      muted: false)
    AccountAgentsBlock(session: session, accountID: "mailbox:\(mailbox.id)")
    AppsAction(
      title: adminText("settingsConnections.emailAddresses.wizard.continue"), variant: .primary
    ) { offersClients = true }
  }

  @ViewBuilder private func clients(_ mailbox: ChatValue) -> some View {
    let address = ["address": mailbox["address"].text]
    NessieSection {
      NessieListRow(
        clientsOnly
          ? adminText("settingsConnections.emailAddresses.wizard.restrictedClientsLead", address)
          : adminText("settingsConnections.emailAddresses.wizard.clientsLead", address),
        subtitle: clientsOnly
          ? adminText("settingsConnections.emailAddresses.wizard.restrictedClientsReadOnly")
          : adminText("settingsConnections.emailAddresses.wizard.clientsReadOnly"),
        titleLines: 8, subtitleLines: 12)
    }
    AppsFailure(message: write.failure)
    AppsAction(
      title: adminText("settingsConnections.emailAddresses.wizard.addToClients"), variant: .primary,
      disabled: write.busy
    ) { enroll(mailbox) }
    AppsAction(
      title: adminText("settingsConnections.emailAddresses.wizard.notNow"), disabled: write.busy
    ) {
      session.open(clientsOnly ? "/comms/accounts" : "/admin/email-addresses")
    }
  }

  private func enroll(_ mailbox: ChatValue) {
    let fallback = adminText("comms.accounts.enrollError")
    write.run(session, fallback: fallback) {
      let endpoint: ChatValue
      do {
        endpoint = try await session.post(
          "/api/v1/comms/endpoints", ["mailboxConnectionId": mailbox.id])
      } catch {
        throw ChatFailure(message: fallback)
      }
      session.open("/comms/accounts/\(adminSegment(endpoint.id))")
    }
  }
}
