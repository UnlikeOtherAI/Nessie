import NessieUI
import SwiftUI

/// Whose rows the calendar shows: everybody on the team, or the people ticked (`PeopleFilter` on the web).
struct ClientsCalendarPeople: ViewModifier {
  @Binding var isPresented: Bool
  let roster: [ChatValue]
  /// The people the address names; none is everyone.
  let chosen: [String]
  /// The `people` part of the address, or nil for everyone.
  let change: (String?) -> Void
  @State private var query = ""

  private var everyone: [String] { roster.map { $0["userId"].text } }
  private var shown: [ChatValue] {
    let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
    return term.isEmpty ? roster : roster.filter { calendarPerson($0).localizedCaseInsensitiveContains(term) }
  }

  func body(content: Content) -> some View {
    content.nessieSheet(calendarText("people.label"), isPresented: $isPresented, size: .large) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if roster.count > 8 {
          NessieSearchField(text: $query, placeholder: calendarText("people.search")).nessiePageMargin()
        }
        if shown.isEmpty { NessieNotice(calendarText("people.noMatch")).nessiePageMargin() }
        NessieSection {
          ForEach(shown, id: \.self) { person in
            let id = person["userId"].text
            let ticked = chosen.isEmpty || chosen.contains(id)
            NessieListRow(calendarPerson(person), accessory: ticked ? .check : .none, isSelected: ticked) { toggle(id) }
          }
        }
        if !chosen.isEmpty {
          NessieButton(calendarText("people.showEveryone")) { change(nil) }.nessiePageMargin()
        }
      }
    }
    .onChange(of: isPresented) { _, open in if !open { query = "" } }
  }

  private func toggle(_ id: String) {
    var ids = Set(chosen.isEmpty ? everyone : chosen)
    if ids.contains(id) { ids.remove(id) } else { ids.insert(id) }
    // The last person stays: a calendar of nobody answers no question.
    guard !ids.isEmpty else { return }
    change(ids.count == roster.count ? nil : ids.sorted().joined(separator: ","))
  }
}
