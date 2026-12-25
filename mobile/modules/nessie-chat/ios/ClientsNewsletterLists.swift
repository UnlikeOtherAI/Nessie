import SwiftUI

/** "Sent 1 Oct 2026, 09:30", "Goes out …": the campaign's state with its moment, as the web says it. */
func newsletterStatusSentence(_ campaign: ChatValue) -> String {
  func on(_ key: String, _ field: String) -> String {
    let moment = campaign[field].text.isEmpty ? campaign["updatedAt"].text : campaign[field].text
    return newsletterText("status." + key, ["when": newsletterDate(moment)])
  }
  switch campaign["status"].text {
  case "draft": return on("editedOn", "updatedAt")
  case "scheduled": return on("scheduledFor", "scheduledFor")
  case "sent": return on("sentOn", "sentAt")
  case "sending":
    if campaign["paused"] != .null {
      let until = newsletterInstant(campaign["paused"]["until"].text)?.formatted(date: .omitted, time: .shortened)
      return newsletterText("status.pausedUntil", ["when": until ?? ""])
    }
    let counts = campaign["counts"]
    if counts == .null { return newsletterText("status.sending") }
    return newsletterText("status.sentSoFar",
      ["sent": counts["sent"].count.formatted(), "total": counts["recipients"].count.formatted()])
  default: return ""
  }
}

/** A campaign as its row on the web's list reads: what it is, where it stands, who it goes to and how it did. */
struct NewsletterCampaignRow: View {
  let campaign: ChatValue
  let lists: [ChatValue]
  var body: some View {
    let list = lists.first { $0.id == campaign["listId"].text }
    let counts = campaign["counts"]
    let people = counts == .null ? list.map { $0["count"].count } : counts["recipients"].count
    let subject = campaign["subject"].text
    VStack(alignment: .leading) {
      Text(campaign.label)
      Text(subject.isEmpty ? newsletterText("table.noSubject") : subject).foregroundStyle(.secondary)
      Text(newsletterStatusSentence(campaign)).font(.caption)
      Text([list?.label ?? newsletterText("table.noList"),
            people.map { newsletterText("table.people", ["count": $0.formatted()]) } ?? ""]
        .filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption)
      if campaign["status"].text == "sent", counts != .null {
        let metrics = NewsletterMetrics(counts: counts)
        let percent = FloatingPointFormatStyle<Double>.Percent.percent.precision(.fractionLength(0...1))
        Text(newsletterText("table.ratesLine", ["opened": metrics.rate("opened").formatted(percent),
          "clicked": metrics.rate("clicked").formatted(percent)])).font(.caption)
        Text(newsletterText("table.left") + ": " + metrics.left.formatted()).font(.caption)
      }
    }
  }
}

/** A signup form: its title, where people land, how many are in or waiting, and whether it takes signups. */
struct NewsletterSignupFormRow: View {
  let form: ChatValue
  let lists: [ChatValue]
  var body: some View {
    let list = lists.first { $0.id == form["listId"].text }
    let counts = form["counts"]
    let blocked = form["blocked"].text
    VStack(alignment: .leading) {
      Text(form.label)
      Text(form["title"].text).foregroundStyle(.secondary)
      Text(list?.label ?? newsletterText("forms.table.noList"))
        .font(.caption).foregroundStyle(list == nil ? .red : .primary)
      Text(newsletterText("forms.table.inList", ["count": counts["added"].count.formatted()])).font(.caption)
      if counts["confirmed"].count > 0 {
        Text(newsletterText("forms.table.toAdd", ["count": counts["confirmed"].count.formatted()])).font(.caption)
      }
      if counts["pending"].count > 0 {
        Text(newsletterText("forms.table.pending", ["count": counts["pending"].count.formatted()]))
          .font(.caption).foregroundStyle(.secondary)
      }
      if counts["blocked"].count > 0 {
        Text(newsletterText("forms.table.blocked", ["count": counts["blocked"].count.formatted()]))
          .font(.caption).foregroundStyle(.red)
      }
      Text(blocked.isEmpty ? newsletterText("forms.status.open")
        : newsletterText("forms.status.blocked") + " · " + newsletterText("forms.blocked." + blocked)).font(.caption)
      Text(newsletterText("forms.table.created") + ": " + newsletterDate(form["createdAt"].text))
        .font(.caption).foregroundStyle(.secondary)
    }
  }
}

/** The whole send's count behind each recipients filter. */
func newsletterRecipientCount(_ counts: ChatValue, _ filter: String) -> Int? {
  if counts == .null { return nil }
  let metrics = NewsletterMetrics(counts: counts)
  switch filter {
  case "all": return counts["recipients"].count
  case "unopened": return max(0, metrics.delivered - counts["opened"].count)
  case "unsubscribed": return metrics.left
  default: return counts[filter].count
  }
}

/** Where a signup stands, and since when. */
func newsletterSignupDetail(_ row: ChatValue) -> String {
  func since(_ key: String, _ field: String) -> String {
    let moment = row[field].text.isEmpty ? row["createdAt"].text : row[field].text
    return newsletterText("forms.signups.detail." + key, ["when": newsletterDate(moment)])
  }
  switch row["state"].text {
  case "pending":
    return row["confirmationSentAt"].text.isEmpty ? newsletterText("forms.signups.detail.pendingUnsent")
      : since("pending", "confirmationSentAt")
  case "confirmed": return since("confirmed", "confirmedAt")
  case "added": return since("added", "addedAt")
  case "blocked":
    let code = row["blockedCode"].text
    return newsletterText("forms.signups.blocked." + (code.isEmpty ? "invalid" : code))
  case "expired": return newsletterText("forms.signups.detail.expired")
  default: return ""
  }
}

/** The page or the link a signup came in through. */
func newsletterSignupSource(_ row: ChatValue) -> String {
  if row["source"].text == "hosted" { return newsletterText("forms.signups.source.hosted") }
  let origin = row["pageOrigin"].text
  return origin.isEmpty ? newsletterText("forms.signups.source.embed")
    : newsletterText("forms.signups.source.embedAt", ["origin": origin])
}
