import Foundation

/// A newsletter refusal in the app's words. The server names it with a code; its prose is never shown.
func newsletterRefusal(_ error: Error, _ otherwise: String = newsletterText("errors.notSaved")) -> String {
  guard let failure = error as? ChatFailure else { return otherwise }
  // A sentence the app threw itself has no status and is already in the reader's language.
  if failure.status == nil && failure.code.isEmpty { return failure.message.isEmpty ? otherwise : failure.message }
  if failure.code == "NEWSLETTER_NOT_READY" {
    let steps = failure.details["missing"].items.map { newsletterText("setup.steps." + $0.text) }
    if !steps.isEmpty {
      return newsletterText("setup.notReady", ["steps": steps.formatted(.list(type: .and))])
    }
  }
  let key = "errors." + failure.code
  let sentence = newsletterText(key)
  return failure.code.isEmpty || sentence == key ? otherwise : sentence
}
