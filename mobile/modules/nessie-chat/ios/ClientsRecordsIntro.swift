import NessieUI
import SwiftUI

/// How far a person has reached the team, and a second contact that is linked to them too.
struct RecordsPersonIntro: View {
  let api: ChatAPI
  let name: String
  let contacts: [ChatValue]
  let linked: Set<String>
  /// Opens the merge review with that contact.
  let review: (String) -> Void
  @Environment(\.horizontalSizeClass) private var width
  private var identities: [ChatValue] {
    contacts.flatMap { $0["identities"].items }.filter { linked.contains($0.id) }
  }
  private var line: String {
    let latest = identities.map { $0["lastSeenAt"].text }.max() ?? ""
    guard !latest.isEmpty else { return recordsText("person.notReached") }
    let time = DevTime.relative(latest)
    let channels = Set(identities.flatMap { $0["endpoints"].items.map(\.id) }).count
    guard channels > 0 else { return recordsFill("reader.lastActive", ["time": time]) }
    let language = chatLocale().language.languageCode?.identifier ?? "en"
    let form = channels == 1 ? "one" : language == "cs" && (2...4).contains(channels) ? "few" : "other"
    return recordsFill("contact.reached_" + form, ["count": String(channels)]) + " · " +
      recordsFill("person.lastActive", ["time": time])
  }
  var body: some View {
    Section {
      HStack(spacing: NessieSpace.s12) {
        // A phone's title row is the name's alone, as on the web.
        if width == .regular {
          ClientsFace(api: api, name: contacts.first?.label ?? name, path: contacts.first?["pictureUrl"].text ?? "")
        }
        Text(line).foregroundStyle(.secondary)
      }
      ForEach(contacts.dropFirst(), id: \.id) { other in
        Text(recordsFill("person.duplicate", ["name": other.label]))
        Button(recordsText("suggestions.review")) { review(other.id) }
          .disabled(!(contacts.first?["canAct"].yes ?? false) || !other["canAct"].yes)
      }
    }
  }
}

func recordsFill(_ key: String, _ values: [String: String]) -> String {
  values.reduce(recordsText(key)) { $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value) }
}

/// An open follow-up as the person page lists it: who has it, when it is due and when they are reminded.
struct RecordsFollowUp: View {
  let task: ChatValue
  let open: () -> Void
  private var overdue: Bool {
    chatDate(task["dueDate"].text).map { $0 < Date() } ?? false
  }
  private var reminder: String {
    let at = task["remindAt"].text
    if at.isEmpty { return recordsText("tasks.none") }
    return at == task["dueDate"].text ? recordsText("personJournal.atDueTime") : DevTime.dateTime(at)
  }
  var body: some View {
    Button(action: open) {
      VStack(alignment: .leading) {
        Text(task.label)
        Text(recordsText("tasks.assignee") + ": " + task["assigneeName"].text).font(.caption)
        Text(recordsText("tasks.due") + ": " +
          (task["dueDate"].text.isEmpty ? recordsText("tasks.none") : DevTime.dateTime(task["dueDate"].text)) +
          (overdue ? " · " + recordsText("tasks.overdue") : ""))
          .font(.caption).foregroundStyle(overdue ? Color.red : Color.secondary)
        Text(recordsText("tasks.reminder") + ": " + reminder).font(.caption).foregroundStyle(.secondary)
      }
    }
  }
}
