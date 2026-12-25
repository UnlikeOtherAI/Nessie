import NessieUI
import SwiftUI

/// Host, port and transport of one mail leg, shared by connecting a mailbox and editing its servers.
struct MailServerFields: View {
  /// `imap` or `smtp`.
  let leg: String
  @Binding var host: String
  @Binding var port: String
  @Binding var security: String
  var disabled = false
  /// Whether "Automatic" is offered, which sends no transport at all.
  var automatic = true
  var hostError: String?

  private var direction: String {
    leg == "imap"
      ? adminText("mailConnections.setup.incoming") : adminText("mailConnections.setup.outgoing")
  }

  private var securityLabel: String {
    direction + " · " + adminText("mailConnections.setup.security")
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieFormField(direction + " · " + adminText("mailConnections.setup.mailServer"), error: hostError) {
        NessieTextField("", text: $host, hasError: hostError != nil)
          .keyboardType(.URL)
          .textInputAutocapitalization(.never)
          .autocorrectionDisabled()
          .disabled(disabled)
      }
      NessieFormField(direction + " · " + adminText("mailConnections.setup.port")) {
        NessieTextField(automatic ? adminText("mailConnections.setup.automatic") : "", text: $port)
          .keyboardType(.numberPad)
          .disabled(disabled)
      }
      if disabled {
        NessieValueRow(securityLabel, value: security.uppercased())
      } else {
        NessieFormField(securityLabel) {
          NessieSelect(securityLabel, selection: $security, options: options)
        }
      }
    }
    .nessiePageMargin()
  }

  private var options: [NessieOption<String>] {
    var list = automatic ? [NessieOption("", adminText("mailConnections.setup.automatic"))] : []
    list += ["tls", "starttls"].map { NessieOption($0, $0.uppercased()) }
    return list
  }
}
