import Foundation

/// Why a call could not be started and where the person can put it right, as the web's
/// `StartCallFailureDialog`. Keyed on the server's code, never on its words.
struct CallStartFailure: Equatable {
  let code: String
  /// The call already running in the channel, when that is why.
  let running: URL?

  init(code: String, running: URL? = nil) {
    self.code = code
    self.running = code == "ACTIVE_CALL_EXISTS" ? running : nil
  }

  var title: String {
    L(code == "ACTIVE_CALL_EXISTS" ? "Call already in progress" : "Couldn’t start call")
  }

  var message: String {
    switch code {
    case "GOOGLE_NOT_CONNECTED": return L("Connect Google before starting a Google Meet call.")
    case "GOOGLE_ACCOUNT_AMBIGUOUS":
      return L("More than one Google account is connected. Disconnect the one you do not want used.")
    case "MEET_SCOPE_MISSING": return L("Reconnect Google to allow Nessie to create Google Meet links.")
    case "GOOGLE_REAUTH_REQUIRED": return L("Reconnect Google before starting this call.")
    case "MICROSOFT_NOT_CONNECTED": return L("Connect Microsoft before starting a Microsoft Teams call.")
    case "TEAMS_SCOPE_MISSING":
      return L("Allow Nessie to create Teams meeting links on the Microsoft 365 page.")
    case "MICROSOFT_REAUTH_REQUIRED": return L("Sign in with Microsoft again before starting this call.")
    case "MICROSOFT_ACCOUNT_AMBIGUOUS":
      return L("More than one Microsoft account is connected. Disconnect the one you do not want used.")
    case "TEAMS_LINK_FAILED":
      return L("Microsoft Teams could not create a link. Teams meetings need a work or school account.")
    case "ACTIVE_CALL_EXISTS":
      return L(running == nil ? "A call is already happening in this channel."
        : "A call is already happening in this channel. You can join it.")
    default: return L("Unable to start a call right now. Try again.")
    }
  }

  /// Manage existing accounts when the service cannot pick one for the call.
  var connection: (title: String, path: String)? {
    switch code {
    case "GOOGLE_ACCOUNT_AMBIGUOUS":
      return (L("Connected accounts"), "/settings/accounts")
    case "MICROSOFT_ACCOUNT_AMBIGUOUS":
      return (L("Manage Microsoft 365"), "/admin/apps/integrations/microsoft-365")
    case "GOOGLE_NOT_CONNECTED", "MEET_SCOPE_MISSING", "GOOGLE_REAUTH_REQUIRED":
      return (L("Connect Google"), "/settings/accounts")
    case "MICROSOFT_NOT_CONNECTED", "TEAMS_SCOPE_MISSING", "MICROSOFT_REAUTH_REQUIRED", "TEAMS_LINK_FAILED":
      return (L("Connect Microsoft"), "/admin/apps/integrations/microsoft-365")
    default: return nil
    }
  }
}
