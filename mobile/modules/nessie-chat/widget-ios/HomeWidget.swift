import AppIntents
import SwiftUI
import WidgetKit

/// The widgets a person described, on their Home Screen (docs/standards/home-widgets.md). It is one widget to iOS:
/// which design it shows is chosen by touching and holding it.
struct HomeWidget: Widget {
  static let kind = "works.nessie.home-widget"

  var body: some WidgetConfiguration {
    AppIntentConfiguration(kind: Self.kind, intent: ChooseHomeWidget.self, provider: HomeWidgetTimeline()) { entry in
      HomeWidgetScene(entry: entry)
    }
    .configurationDisplayName(Text("widget.name"))
    .description(Text("widget.description"))
    .supportedFamilies([.systemSmall, .systemMedium, .systemLarge, .systemExtraLarge])
    .contentMarginsDisabled()
  }
}

struct ChooseHomeWidget: WidgetConfigurationIntent {
  static let title: LocalizedStringResource = "widget.choose"
  static let description = IntentDescription("widget.choose.description")

  @Parameter(title: "widget.parameter")
  var widget: HomeWidgetChoice?
}

struct HomeWidgetChoice: AppEntity {
  static let typeDisplayRepresentation: TypeDisplayRepresentation = "widget.parameter"
  static let defaultQuery = HomeWidgetChoices()

  // One name a line: Apple's App Intents extractor stops the build at `let name, team`.
  let id: String
  let name: String
  let team: String

  var displayRepresentation: DisplayRepresentation {
    DisplayRepresentation(title: "\(name)", subtitle: "\(team)")
  }

  init?(_ record: HomeWidgetRecord) {
    guard let design = record.design else { return nil }
    (id, name, team) = (record.id, design.name, record.teamName)
  }
}

struct HomeWidgetChoices: EntityQuery {
  private var all: [HomeWidgetChoice] {
    (HomeWidgetStore.shared?.all() ?? []).compactMap(HomeWidgetChoice.init)
  }

  func entities(for identifiers: [String]) async throws -> [HomeWidgetChoice] {
    identifiers.compactMap { HomeWidgetStore.shared?.record($0).flatMap(HomeWidgetChoice.init) }
  }

  func suggestedEntities() async throws -> [HomeWidgetChoice] { all }

  /// A widget just added shows the design worked on last, so it is never an empty box.
  func defaultResult() async -> HomeWidgetChoice? { all.first }
}

struct HomeWidgetEntry: TimelineEntry {
  let date: Date
  let record: HomeWidgetRecord?
  let content: HomeWidgetContent?
  /// The values are old, or there is no key to read new ones with.
  var needsApp = false
}

struct HomeWidgetTimeline: AppIntentTimelineProvider {
  /// iOS gives a widget some 40 to 70 updates a day, and decides itself when.
  private static let pause: TimeInterval = 20 * 60
  private static let old: TimeInterval = 24 * 60 * 60

  func placeholder(in context: Context) -> HomeWidgetEntry {
    let record = HomeWidgetStore.shared?.all().first { $0.design != nil }
    return HomeWidgetEntry(date: .now, record: record, content: record?.design?.sample)
  }

  func snapshot(for intent: ChooseHomeWidget, in context: Context) async -> HomeWidgetEntry {
    guard let record = chosen(intent) else { return placeholder(in: context) }
    let kept = HomeWidgetStore.shared?.readContent(record.id)
    return HomeWidgetEntry(date: .now, record: record, content: kept ?? record.design?.sample)
  }

  func timeline(for intent: ChooseHomeWidget, in context: Context) async -> Timeline<HomeWidgetEntry> {
    let now = Date.now
    guard let store = HomeWidgetStore.shared, let record = chosen(intent), let design = record.design else {
      return Timeline(entries: [HomeWidgetEntry(date: now, record: nil, content: nil)], policy: .never)
    }
    var content: HomeWidgetContent?
    var needsApp = false
    if design.readsData {
      switch await HomeWidgetReading(store: store).read(record) {
      case .fresh(let fresh): content = fresh
      case .ended: needsApp = true
      case .later:
        content = store.readContent(record.id)
        needsApp = content.map { now.timeIntervalSince($0.fetchedAt) > Self.old } ?? false
      }
    } else {
      content = design.sample
    }
    var entries = [HomeWidgetEntry(date: now, record: record, content: content, needsApp: needsApp)]
    // The date on a widget turns over at midnight, whether or not an update comes then.
    let next = now.addingTimeInterval(Self.pause)
    let midnight = Calendar.current.nextDate(
      after: now, matching: DateComponents(hour: 0), matchingPolicy: .nextTime)
    if let midnight, midnight.timeIntervalSince(now) < 12 * 60 * 60 {
      entries.append(HomeWidgetEntry(date: midnight, record: record, content: content, needsApp: needsApp))
    }
    return Timeline(entries: entries, policy: .after(next))
  }

  private func chosen(_ intent: ChooseHomeWidget) -> HomeWidgetRecord? {
    intent.widget.flatMap { HomeWidgetStore.shared?.record($0.id) }
  }
}
