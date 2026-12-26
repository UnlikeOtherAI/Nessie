import Foundation

/// The web's sentence for a refused action (`refusalCopy` in `admin/src/facades/forms/form-errors.ts`):
/// chosen by status, never the server's own English. Anything else says `fallback`.
func familyRefusalText(_ error: Error, _ fallback: String) -> String {
  guard let failure = error as? ChatFailure, let status = failure.status else { return fallback }
  switch status {
  case 401: return familyText("forms.signInAgain")
  case 403: return familyText("forms.forbidden")
  case 503 where failure.code == "UOA_AUTHORIZATION_UNAVAILABLE":
    return familyText("forms.accessUnavailable")
  case 502, 503, 504: return familyText("forms.serviceUnavailable")
  default: return fallback
  }
}
