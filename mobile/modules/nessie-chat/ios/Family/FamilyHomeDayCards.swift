import NessieUI
import SwiftUI

/// Today: the day's entries from the week the family shares, earliest first, with the Calendar's
/// own row. A grown-up sees the whole family's day, the start of tomorrow, and can add an entry;
/// a child sees what is theirs and what is everyone's.
struct FamilyTodayCard: View {
  @ObservedObject var model: FamilyHomeModel
  let viewer: FamilyViewer
  let limit: Int
  let navigate: (String) -> Void

  /// How much of tomorrow a grown-up's card shows once today is listed.
  private static let tomorrowRows = 3

  private var own: Bool { viewer.presentation != .grownUp }

  var body: some View {
    NessieSectionHeader(familyText("home.today.title")) {
      NessieLink(familyText(viewer.presentation == .young ? "home.today.day" : "home.today.week")) {
        navigate(FamilyRoute.calendar)
      }
    }
    NessieSection {
      NessieLoadState(model.day, skeleton: .list, retry: nil, content: { day in
        let days = day.days.map { own ? $0.shown(for: viewer.userID) : $0 }
        let today = Array((days.first?.entries ?? []).prefix(own ? limit : Int.max))
        let tomorrow = own ? [] : Array((days.dropFirst().first?.entries ?? []).prefix(Self.tomorrowRows))
        if today.isEmpty {
          Text(familyText("home.today.empty")).nessieText(.body, .inkMuted).nessiePageMargin()
        }
        ForEach(today) { entry in row(entry, day.faces) }
        if !tomorrow.isEmpty {
          Text(familyText("home.today.tomorrow")).nessieText(.labelStrong, .inkMuted).nessiePageMargin()
          ForEach(tomorrow) { entry in row(entry, day.faces) }
        }
        if !own {
          NessieListRow(familyText("home.today.add"), leading: .icon(.plus, tone: .accent)) {
            navigate(FamilyRoute.calendar + "?new=" + FamilyDay.key(Date()))
          }
        }
        if !viewer.supervised, day.week["people"].items.first(where: { $0["self"].yes })?["calendar"].text
          == "not_connected" {
          NessieListRow(
            familyText("home.today.connect"), leading: .icon(.calendar, tone: .info), accessory: .chevron,
            titleLines: 3
          ) { navigate(FamilyRoute.myself) }
        }
      })
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.today")
  }

  private func row(_ entry: FamilyWeekEntry, _ faces: [String: FamilyFace]) -> some View {
    FamilyCalendarEntryRow(entry: entry, faces: faces) { navigate(FamilyRoute.calendar) }
  }
}

/// Overdue first, then today's, then the rest; inside each, the list's own order (`urgency` in
/// `admin/src/family/home/home-model.ts`).
enum FamilyHomeItems {
  static let previewLimit = 5

  static func urgency(_ item: FamilyListItem, now: Date) -> Int {
    guard let due = FamilyDay.instant(item.task["dueDate"].text) else { return 2 }
    let day = FamilyDay.startOfDay(due)
    let today = FamilyDay.startOfDay(now)
    if day < today { return 0 }
    if day == today { return !FamilyDay.isMidnight(due) && due < now ? 0 : 1 }
    return 2
  }

  /// A card's rows: the open items, and the ones ticked here since Home opened, each kept where
  /// it stood so a tick does not make the list jump.
  static func inPlace(
    open: [FamilyListItem], ticked: [FamilyListItem], tickedHere: Set<String>
  ) -> [FamilyListItem] {
    (open + ticked.filter { tickedHere.contains($0.id) }).sorted {
      let left = $0.task["position"].familyNumber ?? .greatestFiniteMagnitude
      let right = $1.task["position"].familyNumber ?? .greatestFiniteMagnitude
      return left != right ? left < right : $0.task["createdAt"].text < $1.task["createdAt"].text
    }
  }

  static func urgentFirst(_ items: [FamilyListItem], limit: Int, now: Date) -> [FamilyListItem] {
    let ranked = items.enumerated().map { (index: $0.offset, item: $0.element, rank: urgency($0.element, now: now)) }
    return ranked.sorted { $0.rank != $1.rank ? $0.rank < $1.rank : $0.index < $1.index }.prefix(limit).map(\.item)
  }
}

/// Your jobs: what on To do is given to this person, with how many of today's are done.
struct FamilyJobsCard: View {
  let api: ChatAPI
  @ObservedObject var list: FamilyListModel
  let viewer: FamilyViewer
  let limit: Int

  @State private var tickedHere: Set<String> = []

  private func mine(_ item: FamilyListItem) -> Bool { item.task["assigneeUserId"].text == viewer.userID }

  var body: some View {
    if case .loaded = list.phase {
      let today = FamilyDay.startOfDay(Date())
      let done = list.ticked.filter {
        mine($0) && (FamilyDay.instant($0.task["updatedAt"].text) ?? .distantPast) >= today
      }.count
      let total = done + list.open.filter(mine).count
      let rows = FamilyHomeItems.urgentFirst(
        FamilyHomeItems.inPlace(open: list.open, ticked: list.ticked, tickedHere: tickedHere).filter(mine),
        limit: limit, now: Date())
      NessieSection(familyText("home.jobs.title")) {
        if total > 0 {
          NessieProgressBar(
            value: Double(done) / Double(total),
            label: familyText("home.jobs.progress", ["done": String(done), "total": String(total)]),
            tone: done == total ? .success : .accent
          )
          .nessiePageMargin()
        }
        if rows.isEmpty {
          Text(familyText(total > 0 ? "home.jobs.allDone" : "home.jobs.empty"))
            .nessieText(.body, .inkMuted)
            .nessiePageMargin()
        }
        ForEach(rows) { item in
          FamilyListItemRow(item: item, person: nil, onToggle: { toggle(item) }, onOpen: { toggle(item) })
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.home.jobs")
      if let refusal = list.refusal { FamilyRefusalLine(text: refusal) }
    }
  }

  private func toggle(_ item: FamilyListItem) {
    if item.ticked { tickedHere.remove(item.id) } else { tickedHere.insert(item.id) }
    list.toggle(item, api: api)
  }
}

/// Shopping or To do on Home: its first open items with one-tap ticks, a field to add, and the
/// way to the whole list. To do shows what is this person's or nobody's, urgent first.
struct FamilyHomeListCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyListModel
  let list: FamilyList
  let viewer: FamilyViewer
  let navigate: (String) -> Void

  @State private var draft = ""
  @State private var tickedHere: Set<String> = []

  private var shopping: Bool { list.kind == .shopping }

  private var title: String {
    list.name.isEmpty ? familyText(shopping ? "home.lists.shopping" : "home.lists.toDo") : list.name
  }

  var body: some View {
    NessieSectionHeader(title) {
      NessieLink(familyText("home.lists.open")) { navigate(FamilyRoute.list(list.id)) }
    }
    NessieSection {
      NessieLoadState(
        model.phase, skeleton: .list, retry: { Task { await model.load(api, boardID: list.id) } },
        content: { _ in
          let rows = self.rows
          if rows.isEmpty {
            Text(familyText(shopping ? "home.lists.shoppingEmpty" : "home.lists.toDoEmpty"))
              .nessieText(.body, .inkMuted)
              .nessiePageMargin()
          }
          ForEach(rows) { item in
            FamilyListItemRow(
              item: item, person: nil, onToggle: { toggle(item) }, onOpen: { navigate(FamilyRoute.list(list.id)) })
          }
          FamilyAddItemField(
            text: $draft, placeholder: familyText("home.lists.add"), busy: model.adding, photo: nil
          ) { add() }
        })
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier(shopping ? "family.home.shopping" : "family.home.toDo")
    if let refusal = model.refusal { FamilyRefusalLine(text: refusal) }
  }

  private var rows: [FamilyListItem] {
    let placed = FamilyHomeItems.inPlace(open: model.open, ticked: model.ticked, tickedHere: tickedHere)
    if shopping { return Array(placed.prefix(FamilyHomeItems.previewLimit)) }
    let mine = placed.filter {
      let person = $0.task["assigneeUserId"].text
      return person.isEmpty || person == viewer.userID
    }
    return FamilyHomeItems.urgentFirst(mine, limit: FamilyHomeItems.previewLimit, now: Date())
  }

  private func toggle(_ item: FamilyListItem) {
    if item.ticked { tickedHere.remove(item.id) } else { tickedHere.insert(item.id) }
    model.toggle(item, api: api)
  }

  private func add() {
    let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else { return }
    draft = ""
    Task { await model.add(title, api: api) }
  }
}

/// A child's one field to put something on the shopping list, and that it is on it.
struct FamilyAddShoppingCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyListModel

  @State private var draft = ""
  @State private var added: String?

  var body: some View {
    NessieSection {
      FamilyAddItemField(
        text: $draft, placeholder: familyText("home.lists.addChild"), busy: model.adding, photo: nil
      ) { add() }
      if let added, model.refusal == nil {
        Text(familyText("home.lists.added", ["title": added])).nessieText(.footnote, .inkMuted).nessiePageMargin()
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.addShopping")
    if let refusal = model.refusal { FamilyRefusalLine(text: refusal) }
  }

  private func add() {
    let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else { return }
    draft = ""
    added = nil
    Task { @MainActor in
      await model.add(title, api: api)
      if model.refusal == nil { added = title }
    }
  }
}
