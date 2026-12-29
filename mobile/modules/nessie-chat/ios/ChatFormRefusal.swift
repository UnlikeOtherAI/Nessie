import Foundation

/// Why a form was refused, as the web says it: by status, never in the server's words.
func chatFormError(_ error: Error, _ fallback: String) -> String {
  if let failure = error as? ChatFailure, failure.code == "CHANNEL_ANNOUNCEMENT_POLICY" {
    switch failure.details["reason"].text {
    case "public_required": return L("Mandatory announcements require a public channel.")
    case "mandatory_enabled": return L("Turn off mandatory announcements before making this channel protected.")
    case "confirmation_required":
      return L("This channel must stay public while it contains announcements that require confirmation.")
    case "automation_attached":
      return L("Remove agents, triggers and workflows from this channel before making it read-only.")
    default: break
    }
  }
  switch (error as? ChatFailure)?.status {
  case 401: return L("Your session has expired. Sign in again.")
  case 403: return L("You do not have permission to do that.")
  case 502, 503, 504: return L("The service is temporarily unavailable. Try again in a moment.")
  default: return L(fallback)
  }
}
