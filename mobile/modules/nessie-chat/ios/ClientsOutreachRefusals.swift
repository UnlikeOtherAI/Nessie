import Foundation

/// The server names a refusal with a code; the sentence for it is the app's. Anything it did not name
/// reads as the caller's own sentence, never as the server's prose.
func reachRefusal(_ error: Error, _ otherwise: String) -> String {
  reachNamed("r.errors.", error, otherwise)
}

/// The template screens word the same codes for someone writing, not sending.
func reachTemplateRefusal(_ error: Error, _ otherwise: String) -> String {
  reachNamed("t.errors.", error, otherwise)
}

private func reachNamed(_ prefix: String, _ error: Error, _ otherwise: String) -> String {
  guard let code = (error as? ChatFailure)?.code, !code.isEmpty else { return otherwise }
  let key = prefix + code
  let sentence = reachText(key, ["field": "{{first_name}}"])
  return sentence == key ? otherwise : sentence
}

func reachWhen(_ value: ChatValue) -> String {
  reachDate(value.text)?.formatted(date: .abbreviated, time: .shortened) ?? ""
}

/// The status and its moment in one sentence, as the web's lists say it.
func reachStatusSentence(_ batch: ChatValue) -> String {
  switch batch["status"].text {
  case "draft": return reachText("r.status.editedOn", ["when": reachWhen(batch["updatedAt"])])
  case "proposed": return reachText("r.status.proposedSentence")
  case "approved":
    let due = reachWhen(batch["scheduledFor"])
    return reachText("r.status.scheduledFor", ["when": due.isEmpty ? reachWhen(batch["updatedAt"]) : due])
  case "sending":
    return reachText("r.status.sentSoFar", ["sent": String(batch["counts"]["sent"].count),
      "total": String(batch["counts"]["recipients"].count)])
  case "paused":
    let until = reachWhen(batch["paused"]["until"])
    return until.isEmpty ? reachText("r.status.pausedSentence") : reachText("r.status.pausedUntil", ["when": until])
  case "sent":
    let sent = reachWhen(batch["sentAt"])
    return reachText("r.status.sentOn", ["when": sent.isEmpty ? reachWhen(batch["updatedAt"]) : sent])
  case "cancelled":
    // Stopping a batch does not unsend what had gone, so the recorded count stands beside the word.
    let stopped = reachText("r.status.cancelledSentence")
    let total = batch["counts"]["recipients"].count
    return total == 0 ? stopped : stopped + " · " + reachText("r.status.sentSoFar",
      ["sent": String(batch["counts"]["sent"].count), "total": String(total)])
  case "rejected": return reachText("r.status.rejectedSentence")
  default: return ""
  }
}

/// An Outbox failure in the app's words: a sentence the app threw itself, the one code the Outbox
/// words, or the caller's own.
func reachOutboxRefusal(_ error: Error, _ otherwise: String = reachText("b.problem.action")) -> String {
  guard let failure = error as? ChatFailure else { return otherwise }
  if failure.code == "OUTBOX_RECIPIENTS_INVALID" { return reachText("b.message.invalidAddresses") }
  if failure.status == 409 { return reachText("b.problem.conflict") }
  if failure.status == nil && failure.code.isEmpty && !failure.message.isEmpty { return failure.message }
  return otherwise
}
