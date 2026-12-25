import NessieUI
import SwiftUI

/// Another mailbox, the person's own: the web's mailbox form (`MailboxConnectionForm`), which the work
/// app's accounts draw too. The server finds the mail servers from the address and password; when it
/// cannot, the form asks for one server, then the one leg still missing, then every setting by hand.
struct FamilySetupMailbox: View {
  let api: ChatAPI
  let connected: (ChatValue) -> Void

  var body: some View {
    MailboxConnectForm(api: api, connected: connected).padding(NessieSpace.s16)
  }
}
