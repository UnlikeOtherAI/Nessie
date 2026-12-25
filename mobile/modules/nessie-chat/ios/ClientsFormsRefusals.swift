import Foundation

/// Why a contact form request was refused, in the app's words. The server's prose is never shown.
func formsRefusal(_ error: Error, _ otherwise: String = formsText("errors.notSaved")) -> String {
  guard let failure = error as? ChatFailure else { return otherwise }
  // A sentence the app threw itself has no status and is already in the reader's language.
  if failure.status == nil && failure.code.isEmpty { return failure.message.isEmpty ? otherwise : failure.message }
  let key = "errors." + failure.code
  let sentence = formsText(key)
  if failure.code.isEmpty { return otherwise }
  // The codes it shares with signup forms and newsletters (a list, a mailbox, the CRM) keep their sentences.
  return sentence == key ? newsletterRefusal(error, otherwise) : sentence
}
