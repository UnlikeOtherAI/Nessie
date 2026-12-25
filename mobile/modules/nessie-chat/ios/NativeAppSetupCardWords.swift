import SwiftUI

/// What the app setup card says for one reading of its request: status, detail, recovery and failure lines.
struct NativeAppSetupCardWords {
  let card: ChatValue
  /// The app the request is about: the chosen one, else the first.
  let selected: ChatValue?

  private static let shopifyCatalogID = "15c8ce94-3c9b-42a0-9edc-258acbf35197"
  private var status: String { card["status"].text }
  private var selectedFields: [ChatValue] { selected?["connectionFields"].items ?? [] }
  private var selectedName: String { selected?["displayName"].text ?? "" }

  var statusLabel: String {
    switch status {
    case "awaiting_grant": L("Needs permission")
    case "awaiting_scope_upgrade": L("Needs a wider scope")
    case "cancelled": L("Cancelled")
    case "connecting": L("Signing in")
    case "expired": L("Expired")
    case "failed": L("Could not connect")
    case "needs_secret": L("Needs an API key")
    case "needs_client": L("Needs your API app")
    case "ready": L("Connected")
    case "selecting_resources": L("Choose what to connect")
    case "superseded": L("Replaced by a newer request")
    default: L("Ready to connect")
    }
  }

  var detail: String? {
    if !card["detail"].text.isEmpty { return card["detail"].text }
    let app = selectedName
    switch status {
    case "offered": return nil
    case "expired": return L("This connection request expired before an app was selected.")
    case "needs_secret":
      return String(
        format: selectedFields.isEmpty
          ? L("%@ needs an API key. Enter it below; Nessie checks it before saving.")
          : L("%@ needs its address and an API key. Enter them below; Nessie checks them before saving."),
        app)
    case "failed": return failedDetail
    case "ready": return String(format: L("%@ can now use the approved app access."), card["agent"]["name"].text)
    case "needs_client":
      if selected?["catalogEntryId"].text == Self.shopifyCatalogID {
        return L("Enter the client ID and client secret from your app’s Settings in the Shopify Dev Dashboard.")
      }
      return String(
        format: card["serviceAccount"].yes
          ? L("Set up a service account in %@")
          : L("Register a web app in %@"),
        app)
    default: return L("This connection request is being updated.")
    }
  }

  /// Why a sign-in failed is said in its own line; this only says where to go next.
  private var failedDetail: String? {
    if card["failureCode"].text == "oauth_probe_failed" { return nil }
    return failure(selectedName) != nil ? L("The connection did not finish.")
      : L("The connection did not finish. Open Apps to review the available connection.")
  }

  var recoveryLine: String? {
    let recovery = card["recovery"]
    guard recovery != .null else { return nil }
    if !recovery["resumedAt"].text.isEmpty { return L("Routines resumed. One catch-up has been queued for each.") }
    let failedAt = chatDate(recovery["failedAt"].text)?.formatted(date: .abbreviated, time: .shortened)
    let line = L(
      "Connection failed at %1$@. Paused routines: %2$lld. Reconnecting leaves them paused until you resume.")
    return String(format: line, failedAt ?? recovery["failedAt"].text, Int64(recovery["pausedRoutineCount"].count))
  }

  func failure(_ app: String) -> String? {
    let sentence: String
    switch card["failureCode"].text {
    case "oauth_invalid_client": sentence = L("%@ did not accept that client ID and secret.")
    case "oauth_redirect_mismatch":
      sentence = L("The redirect URI in your %@ app does not match. Copy the one below into it, then try again.")
    case "oauth_access_denied": sentence = L("The connection was cancelled in %@.")
    case "oauth_no_organisation": sentence = L("No organisation was chosen in %@.")
    case "oauth_probe_failed":
      sentence = L("Sign-in finished, but %@ could not verify the connection. Check the account and try again.")
    default: return nil
    }
    return String(format: sentence, app)
  }

  func authLine(_ candidate: ChatValue) -> String {
    let method = candidate["authMethod"].text
    let auth = method == "oauth2" ? L("Sign-in required")
      : method == "none" ? L("No sign-in required") : L("API key required")
    let count = candidate["capabilityCount"]
    guard count != .null else { return auth }
    return auth + " · " + String(format: L("%lld capabilities"), Int64(count.count))
  }

  func trustLabel(_ trust: String, builtIn: Bool) -> String {
    switch trust {
    case "reviewed": L("Reviewed by Nessie")
    case "made": if builtIn { L("Built into Nessie") } else { L("Made by Nessie") }
    case "blocked": L("Blocked")
    default: L("Not reviewed")
    }
  }
}
