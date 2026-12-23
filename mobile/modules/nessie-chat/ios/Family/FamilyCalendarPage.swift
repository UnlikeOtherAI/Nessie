import NessieUI
import SwiftUI

/// What the entry sheet is open on: a new entry for a day, or one that is there.
enum FamilyEntryTarget: Identifiable {
  /// `person` is whose week the screen was showing; nil leaves "who is it for" to be answered.
  case new(day: Date, person: String?)
  case existing(calendar: ChatValue, event: ChatValue)

  var id: String {
    switch self {
    case .new(let day, _): return "new:" + FamilyDay.key(day)
    case .existing(_, let event): return event.id
    }
  }
}

/// `/family/calendar`, as the person looking is shown it
/// (docs/plans/2026-12-22-family-redesign/calendar.md): a grown-up's seven days for everyone, a
/// child's "My week", and a young child's one screen of today. One address for all three; the
/// presentation changes what is drawn, never what the server lets the person read or change.
struct FamilyCalendarPage: View {
  let api: ChatAPI
  /// `?new=YYYY-MM-DD`: Home's "Add" on Today, a link, a page tool.
  let newEntryDay: String?
  let navigate: (String) -> Void
  /// Shows the page's own Calendar, where a person connects theirs and chooses what the family sees.
  let presentWeb: () -> Void

  @State private var phase: NessieLoadPhase<FamilyViewer> = .loading
  @State private var revision = 0

  var body: some View {
    Group {
      if case .loaded(let viewer) = phase {
        if viewer.presentation == .young {
          FamilyYoungDayPage(api: api, viewer: viewer, navigate: navigate)
        } else {
          FamilyWeekPage(
            api: api, viewer: viewer, newEntryDay: newEntryDay, navigate: navigate, presentWeb: presentWeb)
        }
      } else {
        NessieScreen(surface: .grouped) {
          NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { _ in EmptyView() })
        }
        .navigationTitle(familyText("calendar.title"))
      }
    }
    .task(id: revision) { await load() }
  }

  @MainActor private func load() async {
    if case .loaded = phase { return }
    phase = .loading
    do {
      let viewer = try await FamilyViewer.load(api)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(viewer)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed(familyText("calendar.weekError"))
    }
  }
}
