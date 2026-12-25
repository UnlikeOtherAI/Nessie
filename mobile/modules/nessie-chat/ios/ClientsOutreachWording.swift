import Foundation

/** The status word and, when it says more, the sentence that explains it. */
func reachStatusLine(_ batch: ChatValue) -> String {
  let word = reachText("r.status." + batch["status"].text)
  let sentence = reachStatusSentence(batch)
  return sentence.hasPrefix(word) ? sentence : word + " · " + sentence
}

/** A batch in the list: how far it is, where it goes out from, how many it reaches and how many replied. */
func reachBatchDetail(_ batch: ChatValue) -> String {
  let channel = reachText("r.channels." + batch["channel"].text)
  let place = batch["endpoint"] == .null ? reachText("r.table.channelGone", ["channel": channel])
    : reachText("r.table.via", ["channel": channel, "label": batch["endpoint"].label])
  let people = batch["counts"]["recipients"].count
  // Until the audience is fixed there is no count to give, and nobody has replied to what has not gone.
  let reaches = people > 0 ? reachCount("r.table.people", people) : ""
  let replied = ["sent", "sending", "paused"].contains(batch["status"].text)
    ? reachText("r.table.replied") + ": " + batch["counts"]["replied"].count.formatted() : ""
  return [reachStatusLine(batch) + " · " + place, reaches, replied].filter { !$0.isEmpty }.joined(separator: "\n")
}

/** Which channels a template has wording for, in which languages, and how much of it waits for Meta. */
func reachWordingSummary(_ template: ChatValue) -> String {
  let variants = template["variants"].items
  if variants.isEmpty { return reachText("t.list.noWording") }
  let current = variants.filter { row in
    !variants.contains { $0["channel"].text == row["channel"].text && $0["language"].text == row["language"].text
      && $0["revision"].count > row["revision"].count }
  }
  let channels = reachChannels.filter { channel in current.contains { $0["channel"].text == channel } }
  let languages = Set(current.map { $0["language"].text })
    .map { Locale.current.localizedString(forIdentifier: $0) ?? $0 }.sorted()
  let waiting = current.filter { $0["approvalState"].text == "submitted" }.count
  return [channels.map { reachText("r.channels." + $0) }.joined(separator: " · "), languages.joined(separator: ", "),
    waiting > 0 ? reachCount("t.list.waiting", waiting) : ""].filter { !$0.isEmpty }.joined(separator: "\n")
}
