import NessieFamilyUI
import NessieUI
import SwiftUI

/// Today: the day's entries from the week the family shares, earliest first, as rows. A grown-up
/// sees the whole family's day, then the start of tomorrow, and can add an entry; a child sees
/// what is theirs and what is everyone's.
struct FamilyTodayCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyHomeModel
  let viewer: FamilyViewer
  let limit: Int
  let navigate: (String) -> Void

  /// How much of tomorrow a grown-up's card shows once today is listed.
  private static let tomorrowRows = 3
  /// The next entry says how long until it starts inside this many minutes.
  private static let soon = 60

  private var own: Bool { viewer.presentation != .grownUp }

  var body: some View {
    FamSection(familyText("home.today.title"), trailing: {
      FamLink(familyText(viewer.presentation == .young ? "home.today.day" : "home.today.week")) {
        navigate(FamilyRoute.calendar)
      }
    }, content: {
      FamilyLoad(phase: model.day, retry: { Task { await model.readDay(api) } }, content: { day in
        TimelineView(.everyMinute) { clock in content(day, now: clock.date) }
      })
    })
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.today")
  }

  private func content(_ day: FamilyHomeModel.Day, now: Date) -> some View {
    let days = day.days.map { own ? $0.shown(for: viewer.userID) : $0 }
    let today = Array((days.first?.entries ?? []).prefix(own ? limit : Int.max))
    let later = days.dropFirst().first?.entries ?? []
    let tomorrow = own ? [] : Array(later.prefix(Self.tomorrowRows))
    return VStack(alignment: .leading, spacing: 0) {
      if today.isEmpty { FamQuiet(familyText("home.today.empty")) }
      rows(today, of: day.days.first?.entries ?? [], faces: day.faces, now: now)
      if !tomorrow.isEmpty {
        Text(familyText("home.today.tomorrow")).famText(.strong, \.inkMuted)
          .padding(.top, 14).padding(.bottom, FamSpace.hair)
          .accessibilityAddTraits(.isHeader)
        rows(tomorrow, of: later, faces: day.faces, now: now)
      }
      if !own { links(day, now: now) }
    }
  }

  @ViewBuilder private func links(_ day: FamilyHomeModel.Day, now: Date) -> some View {
    FamLink(familyText("home.today.add")) { navigate(FamilyRoute.calendar + "?new=" + FamilyDay.key(now)) }
      .padding(.top, FamSpace.inner)
    let mine = day.week["people"].items.first { $0["self"].yes }
    if !viewer.supervised, mine?["calendar"].text == "not_connected" {
      FamLink(familyText("home.today.connect")) { navigate(FamilyRoute.myself) }.padding(.top, FamSpace.inner)
    }
  }

  private func rows(
    _ entries: [FamilyWeekEntry], of day: [FamilyWeekEntry], faces: [String: FamilyFace], now: Date
  ) -> some View {
    let coming = entries.first { !$0.allDay && $0.kind != .item && $0.start > now }
    return ForEach(entries) { entry in
      FamilyCalendarEntryRow(
        entry: entry, faces: faces, now: now, soon: entry.id == coming?.id ? soon(entry, now: now) : nil,
        clash: FamilyClashWords.against(entry, day)
      ) { navigate(FamilyRoute.calendar) }
    }
  }

  private func soon(_ entry: FamilyWeekEntry, now: Date) -> String? {
    let minutes = Int((entry.start.timeIntervalSince(now) / 60).rounded(.up))
    return minutes <= Self.soon ? familyCount("home.today.soon", minutes) : nil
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

  /// A person's jobs for today: what is given to them and still open, and what of theirs was
  /// ticked today.
  static func jobs(
    open: [FamilyListItem], ticked: [FamilyListItem], person: String, now: Date
  ) -> (done: Int, total: Int) {
    let today = FamilyDay.startOfDay(now)
    func mine(_ item: FamilyListItem) -> Bool { item.task["assigneeUserId"].text == person }
    let done = ticked.filter {
      mine($0) && (FamilyDay.instant($0.task["updatedAt"].text) ?? .distantPast) >= today
    }.count
    return (done, done + open.filter(mine).count)
  }
}

/// Your jobs: what on To do is given to this person, with how many of today's are done. A young
/// child's are cards with one large tick each.
struct FamilyJobsCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyListModel
  let list: FamilyList
  let viewer: FamilyViewer
  let limit: Int
  let navigate: (String) -> Void

  @State private var tickedHere: Set<String> = []

  private var young: Bool { viewer.presentation == .young }

  var body: some View {
    let progress = FamilyHomeItems.jobs(
      open: model.open, ticked: model.ticked, person: viewer.userID, now: Date())
    let words = familyText(
      "home.jobs.progress", ["done": String(progress.done), "total": String(progress.total)])
    FamSection(familyText("home.jobs.title"), trailing: {
      if progress.total > 0 { Text(words).famText(.note, \.inkMuted).monospacedDigit() }
    }, content: {
      FamilyLoad(phase: model.phase, retry: { Task { await model.load(api, boardID: list.id) } }, content: { _ in
        if progress.total == 0 { FamQuiet(familyText("home.jobs.empty")) }
        if progress.total > 0, !young {
          FamProgress(Double(progress.done) / Double(progress.total), label: words).padding(.bottom, 6)
        }
        if progress.total > 0, progress.done == progress.total {
          FamNotice(familyText("home.jobs.allDone"), icon: .check, tone: .good)
        }
        rows
      })
      if let refusal = model.refusal { FamilyRefusal(refusal) }
    })
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.jobs")
  }

  @ViewBuilder private var rows: some View {
    let items = FamilyHomeItems.urgentFirst(
      FamilyHomeItems.inPlace(open: model.open, ticked: model.ticked, tickedHere: tickedHere)
        .filter { $0.task["assigneeUserId"].text == viewer.userID },
      limit: limit, now: Date())
    if young {
      VStack(spacing: FamSpace.inner) {
        ForEach(items) { item in
          let title = item.title.isEmpty ? familyText("lists.untitled") : item.title
          FamJobCard(
            title, label: familyText(item.ticked ? "lists.item.untick" : "lists.item.tick", ["title": title]),
            isDone: item.ticked
          ) { toggle(item) }
        }
      }
    } else {
      FamRows {
        ForEach(items) { item in
          FamilyListItemRow(
            item: item, person: nil, onToggle: { toggle(item) }, onOpen: { navigate(FamilyRoute.list(list.id)) })
        }
      }
    }
  }

  private func toggle(_ item: FamilyListItem) {
    if item.ticked { tickedHere.remove(item.id) } else { tickedHere.insert(item.id) }
    model.toggle(item, api: api)
  }
}

/// Shopping or To do on Home: its first open items with one-tap ticks and the way to the whole
/// list. Shopping has a field to add; To do shows what is this person's or nobody's, urgent first.
struct FamilyHomeListCard: View {
  let api: ChatAPI
  @ObservedObject var model: FamilyListModel
  let list: FamilyList
  let viewer: FamilyViewer
  let navigate: (String) -> Void

  @State private var draft = ""
  @State private var tickedHere: Set<String> = []

  private var shopping: Bool { list.kind == .shopping }

  var body: some View {
    FamSection(familyText(shopping ? "home.lists.shopping" : "home.lists.toDo"), trailing: {
      FamLink(familyText(shopping ? "home.lists.open" : "home.lists.all")) {
        navigate(shopping ? FamilyRoute.list(list.id) : FamilyRoute.lists)
      }
    }, content: {
      FamilyLoad(phase: model.phase, retry: { Task { await model.load(api, boardID: list.id) } }, content: { loaded in
        let rows = self.rows
        if rows.isEmpty { FamQuiet(familyText(shopping ? "home.lists.shoppingEmpty" : "home.lists.toDoEmpty")) }
        FamRows {
          ForEach(rows) { item in
            FamilyListItemRow(
              item: item, person: loaded.people.first { $0.id == item.task["assigneeUserId"].text },
              onToggle: { toggle(item) }, onOpen: { navigate(FamilyRoute.list(list.id)) })
          }
        }
        if shopping {
          FamilyAddItemField(
            text: $draft, placeholder: familyText("home.lists.add"), busy: model.adding, photo: nil
          ) { add() }
          .padding(.top, 6)
        }
      })
      if let refusal = model.refusal { FamilyRefusal(refusal) }
    })
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier(shopping ? "family.home.shopping" : "family.home.toDo")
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
  let list: FamilyList
  let navigate: (String) -> Void

  @State private var draft = ""
  @State private var added: String?

  var body: some View {
    FamSection(familyText("home.lists.shopping"), trailing: {
      FamLink(familyText("home.lists.open")) { navigate(FamilyRoute.list(list.id)) }
    }, content: {
      FamilyAddItemField(
        text: $draft, placeholder: familyText("home.lists.addChild"), busy: model.adding, photo: nil
      ) { add() }
      if let refusal = model.refusal {
        FamilyRefusal(refusal)
      } else if let added {
        Text(familyText("home.lists.added", ["title": added])).famText(.note, \.inkMuted)
      }
    })
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.home.addShopping")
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
