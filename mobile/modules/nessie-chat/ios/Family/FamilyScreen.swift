import NessieFamilyUI
import NessieUI
import SwiftUI

private struct FamilyRootKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// The first screen of a section: it has no navigation bar and draws its own title.
  var familyRoot: Bool {
    get { self[FamilyRootKey.self] }
    set { self[FamilyRootKey.self] = newValue }
  }
}

/// Every scrolling family screen that can be a section's first: the design system's page under its
/// own header there, and under the navigation bar when it was opened from another screen. What
/// stands on it keeps the page's margin with `nessiePageMargin`.
struct FamilyScreen<Actions: View, Content: View>: View {
  @Environment(\.familyRoot) private var isRoot
  let title: String
  let eyebrow: String?
  let note: String?
  let width: FamPageWidth
  let spacing: CGFloat
  let onRefresh: (@Sendable () async -> Void)?
  let actions: Actions
  let content: Content

  init(
    _ title: String, eyebrow: String? = nil, note: String? = nil, width: FamPageWidth = .content,
    spacing: CGFloat = FamSpace.section, onRefresh: (@Sendable () async -> Void)? = nil,
    @ViewBuilder actions: () -> Actions, @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.eyebrow = eyebrow
    self.note = note
    self.width = width
    self.spacing = spacing
    self.onRefresh = onRefresh
    self.actions = actions()
    self.content = content()
  }

  var body: some View {
    FamPage(width: width, spacing: FamSpace.pad, isUnderStatusBar: isRoot, onRefresh: onRefresh) {
      if isRoot { FamHeader(title, eyebrow: eyebrow) { actions }.nessiePageMargin() }
      if let note, !note.isEmpty { FamQuiet(note).nessiePageMargin() }
      VStack(alignment: .leading, spacing: spacing) { content }
    }
    .navigationTitle(title)
    .toolbar {
      if !isRoot { ToolbarItemGroup(placement: .topBarTrailing) { actions } }
    }
  }
}

extension FamilyScreen where Actions == EmptyView {
  init(
    _ title: String, eyebrow: String? = nil, note: String? = nil, width: FamPageWidth = .content,
    spacing: CGFloat = FamSpace.section, onRefresh: (@Sendable () async -> Void)? = nil,
    @ViewBuilder content: () -> Content
  ) {
    self.init(
      title, eyebrow: eyebrow, note: note, width: width, spacing: spacing, onRefresh: onRefresh,
      actions: { EmptyView() }, content: content)
  }
}

/// The one thing a screen's header is for: in words on a section's first screen, an icon in a bar.
struct FamilyHeaderAction: View {
  @Environment(\.familyRoot) private var isRoot
  let title: String
  let icon: NessieIconName
  let action: () -> Void

  init(_ title: String, icon: NessieIconName = .plus, action: @escaping () -> Void) {
    self.title = title
    self.icon = icon
    self.action = action
  }

  var body: some View {
    if isRoot {
      FamButton(title, icon: icon, action: action)
    } else {
      NessieIconButton(icon, label: title, variant: .plain, size: .compact, action: action)
    }
  }
}

/// A read's state on a family screen: the wait, the refusal with a way to try again, or what came.
struct FamilyLoad<Value, Content: View>: View {
  let phase: NessieLoadPhase<Value>
  var rows = 3
  let retry: (() -> Void)?
  @ViewBuilder let content: (Value) -> Content

  var body: some View {
    switch phase {
    case .loading: FamWaiting(rows: rows)
    case .failed(let message): FamWaiting(failed: message, retry: retry)
    case .loaded(let value): content(value)
    }
  }
}

/// Everybody of the family in one colour each, on every screen: the one they chose, or their turn
/// among the rest in the order of their ids (`useFamilyColours` on the web).
enum FamilyColours {
  static func of(_ users: [ChatValue]) -> [String: FamPersonColour] {
    let people = users.map { user in
      (id: user["userId"].text.isEmpty ? user.id : user["userId"].text,
        chosen: FamPersonColour(rawValue: user["colour"].text))
    }.sorted { $0.id < $1.id }
    let chosen = Set(people.compactMap(\.chosen))
    let free = FamPersonColour.turns.filter { !chosen.contains($0) }
    let turns = free.isEmpty ? FamPersonColour.turns : free
    var next = 0
    var colours: [String: FamPersonColour] = [:]
    for person in people {
      if let own = person.chosen {
        colours[person.id] = own
      } else {
        colours[person.id] = turns[next % turns.count]
        next += 1
      }
    }
    return colours
  }

  /// The same by the name each person is shown under, for the shared components.
  static func byName(_ users: [ChatValue]) -> [String: FamPersonColour] {
    let colours = of(users)
    return Dictionary(
      users.compactMap { user in colours[user.id].map { (user["displayName"].text, $0) } },
      uniquingKeysWith: { first, _ in first })
  }
}
