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

  /// The id of a design. Not an `AppEntity`: built with Xcode 27, a widget is not told which entity was chosen and
  /// gets the default instead (Apple's FB23176939).
  @Parameter(title: "widget.parameter", optionsProvider: HomeWidgetChoices())
  var widget: String?
}

struct HomeWidgetChoices: DynamicOptionsProvider {
  func results() async throws -> ItemCollection<String> {
    let records = (HomeWidgetStore.shared?.all() ?? []).filter { $0.design != nil }
    return ItemCollection {
      ItemSection(
        items: records.map {
          IntentItem($0.id, title: "\($0.design?.name ?? "")", subtitle: "\($0.teamName)")
        })
    }
  }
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
    let record = HomeWidgetStore.shared?.standIn()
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
    if intent.widget != record.id, !context.isPreview { store.keepStandIn(record.id) }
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
    let store = HomeWidgetStore.shared
    if let record = intent.widget.flatMap({ store?.record($0) }), record.design != nil { return record }
    return store?.standIn()
  }
}
