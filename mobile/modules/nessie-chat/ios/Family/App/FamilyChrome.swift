import NessieFamilyUI
import NessieUI
import SwiftUI

/// What the family's tab bar and side column draw. The app core decides all of it
/// (`mobile/src/core/navigation/family-chrome.ts`): which sections stand in the bar and behind
/// More, the one that is open, what is waiting in each, and the person at the column's foot.
struct FamilyChromeModel: Decodable, Equatable {
  struct Reader: Decodable, Equatable { let id, name, colour: String }

  let tabs, more: [String]
  let selected: String
  let waiting: [String: Int]
  let reader: Reader?
  /// Where it stands: `bar` at a phone's foot, `column` down a tablet's side, `narrow` with icons alone.
  let place: String
  /// The home indicator's room, which the bar's own ground covers.
  let floor: CGFloat
  /// A section's first screen is open and nobody is writing, so the bar is there.
  let shown: Bool

  var chosen: FamilyTab { FamilyTab(rawValue: selected) ?? .home }

  /// The tabs of a phone: the person's own, and More when anything sits behind it.
  var barItems: [FamTabItem<FamilyTab>] {
    (tabs + (more.isEmpty ? [] : [FamilyTab.more.rawValue])).compactMap { item($0, under: "family.tabs.") }
  }

  var barSelection: FamilyTab { tabs.contains(selected) ? chosen : .more }

  /// Every section of a tablet; the person stands at the foot.
  var columnItems: [FamTabItem<FamilyTab>] {
    (tabs + more).filter { $0 != FamilyTab.myself.rawValue }.compactMap { item($0, under: "family.column.") }
  }

  private func item(_ key: String, under place: String) -> FamTabItem<FamilyTab>? {
    guard let tab = FamilyTab(rawValue: key) else { return nil }
    // What waits behind More is counted on More, where the bar can show it.
    let count = tab == .more ? more.reduce(0) { $0 + (waiting[$1] ?? 0) } : waiting[key] ?? 0
    return FamTabItem(
      tab, tab.title, icon: tab.icon, count: count,
      spoken: count > 0 ? tab.title + ", " + familyCount("chat.unread", count) : nil, identifier: place + key)
  }
}

final class FamilyChrome: ObservableObject {
  @Published private(set) var model: FamilyChromeModel?

  private struct Column: Decodable { let model: FamilyChromeModel }

  func receive(_ json: String?) {
    let next = json.flatMap { try? JSONDecoder().decode(Column.self, from: Data($0.utf8)) }?.model
    if next != model { model = next }
  }
}

/// The bar or the column, whichever the app asked for. A pressed section is told as `select`, the
/// bar's own height as `height`: it grows with the person's text.
struct FamilyChromeView: View {
  @ObservedObject var chrome: FamilyChrome
  let send: (_ id: String, _ value: String) -> Void
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.accessibilityReduceMotion) private var reduceMotion
  @State private var height: CGFloat = 0

  var body: some View {
    if let model = chrome.model {
      Group {
        if model.place == "bar" {
          VStack(spacing: 0) {
            Spacer(minLength: 0)
            FamTabBar(model.barItems, chosen: model.barSelection, floor: model.floor) { select($0) }
              .onGeometryChange(for: CGFloat.self, of: { $0.size.height }, action: { measured in
                height = measured
                send("height", String(Int(measured.rounded(.up))))
              })
              .accessibilityIdentifier("family.tabs")
              // The bar leaves and returns with the push it belongs to. It moves here, not the view
              // around it: SwiftUI would go on telling VoiceOver the tabs are where that view was.
              .offset(y: model.shown ? 0 : height)
              .opacity(model.shown || height > 0 ? 1 : 0)
              .animation(reduceMotion ? nil : .easeInOut(duration: Self.move), value: model.shown)
          }
        } else {
          FamilySideColumn(model: model, select: select).accessibilityIdentifier("family.column")
        }
      }
      .familyAppearance(palette)
      .ignoresSafeArea(edges: .bottom)
    }
  }

  /// As long as the screen beside it takes to be pushed.
  private static let move = 0.25

  private func select(_ tab: FamilyTab) { send("select", tab.rawValue) }
}

/// A tablet's side column: every section at once, and the person at the foot.
private struct FamilySideColumn: View {
  let model: FamilyChromeModel
  let select: (FamilyTab) -> Void

  private var isNarrow: Bool { model.place == "narrow" }

  var body: some View {
    FamSidebar(
      familyText("shell.navigation.logo"), mark: FamilyArt.mark, items: model.columnItems, chosen: model.chosen,
      isNarrow: isNarrow, choose: select, foot: { foot })
  }

  @ViewBuilder private var foot: some View {
    if let reader = model.reader {
      Button { select(.myself) } label: {
        HStack(spacing: FamSpace.inner) {
          FamDisc(FamPerson(
            id: reader.id, name: reader.name, colour: FamPersonColour(rawValue: reader.colour) ?? .family))
          if !isNarrow {
            Text(reader.name).famText(.item, \.ink).lineLimit(1)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        }
        .padding(.horizontal, isNarrow ? 0 : 10)
        .frame(maxWidth: .infinity, minHeight: 48)
        .contentShape(Rectangle())
      }
      .buttonStyle(FamPressStyle())
      .accessibilityElement(children: .ignore)
      .accessibilityLabel(reader.name)
      .accessibilityAddTraits(model.chosen == .myself ? [.isButton, .isSelected] : .isButton)
      .accessibilityIdentifier("family.column.me")
    }
  }
}
