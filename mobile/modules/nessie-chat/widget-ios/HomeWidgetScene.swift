import SwiftUI
import WidgetKit

/// A widget as it stands on the Home Screen, in StandBy and on the iPad's Lock Screen.
struct HomeWidgetScene: View {
  @Environment(\.widgetFamily) private var family
  @Environment(\.widgetRenderingMode) private var mode
  @Environment(\.showsWidgetContainerBackground) private var hasGround
  let entry: HomeWidgetEntry

  private var size: HomeWidgetSize {
    switch family {
    case .systemSmall: return .small
    case .systemMedium: return .medium
    case .systemExtraLarge: return .extraLarge
    default: return .large
    }
  }

  private var isBare: Bool { !hasGround || mode != .fullColor }

  var body: some View {
    if let record = entry.record, let design = record.design {
      front(design, record)
        .containerBackground(for: .widget) {
          HomeWidgetBackdrop(design: design, picture: HomeWidgetStore.shared?.picture(of: record))
        }
        .widgetURL(Self.address(design.link ?? "/", team: record.teamID))
    } else {
      HomeWidgetInvitation(isSmall: family == .systemSmall)
        .containerBackground(for: .widget) { Color(.systemBackground) }
        .widgetURL(Self.address("/settings/home-widgets", team: nil))
    }
  }

  @ViewBuilder private func front(_ design: HomeWidgetDesign, _ record: HomeWidgetRecord) -> some View {
    if let content = entry.content {
      HomeWidgetFace(
        design: design, content: content, size: size, now: entry.date, isBare: isBare,
        address: { family == .systemSmall ? nil : Self.address($0, team: record.teamID) }
      )
      .overlay(alignment: .bottomTrailing) {
        if entry.needsApp {
          Image(systemName: "arrow.clockwise.circle.fill").font(.footnote)
            .foregroundStyle(ink(design)).padding(8).accessibilityLabel(Text("widget.open"))
        }
      }
    } else {
      VStack(alignment: .leading, spacing: 4) {
        Text(verbatim: design.name).font(.headline)
        Text(entry.needsApp ? "widget.open" : "widget.waiting").font(.footnote).opacity(0.85)
      }
      .foregroundStyle(ink(design))
      .padding(16)
      .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
    }
  }

  @Environment(\.colorScheme) private var scheme

  private func ink(_ design: HomeWidgetDesign) -> Color {
    HomeWidgetPaint(ink: design.ink, scheme: scheme, isBare: isBare, address: { _ in nil }).color(nil)
  }

  /// The app's own scheme, which its router reads as a page of the app in that team
  /// (`mobile/src/core/links/classify.ts`). A web address from the data goes on to the browser.
  static func address(_ target: String, team: String?) -> URL? {
    if target.hasPrefix("https://") { return URL(string: target) }
    guard target.hasPrefix("/"), let scheme = Bundle.main.object(forInfoDictionaryKey: "NessieAppScheme") as? String
    else { return nil }
    var parts = URLComponents()
    parts.scheme = scheme
    parts.host = "home-widget"
    parts.queryItems = [URLQueryItem(name: "path", value: target == "/" ? "/channels" : target)]
      + (team.map { [URLQueryItem(name: "team", value: $0)] } ?? [])
    return parts.url
  }
}

/// A widget added before its person made one.
private struct HomeWidgetInvitation: View {
  let isSmall: Bool

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Image(systemName: "square.grid.2x2").font(.title2).foregroundStyle(.tint)
      Spacer(minLength: 0)
      Text("widget.empty.title").font(.headline)
      if !isSmall { Text("widget.empty.detail").font(.footnote).foregroundStyle(.secondary) }
    }
    .padding(16)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
  }
}
