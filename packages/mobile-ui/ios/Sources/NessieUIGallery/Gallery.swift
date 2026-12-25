import NessieUI
import SwiftUI

/// One page of the gallery: a family of components in all their states, or an example screen.
public struct NessieGalleryPage: Identifiable {
  public enum Kind: String, Sendable {
    /// Every state of one family of components, labelled with the name to type.
    case components
    /// A whole screen built only from the library, to copy the structure from.
    case example
  }

  public let id: String
  public let title: String
  public let summary: String
  public let kind: Kind
  let view: () -> AnyView

  init<Content: View>(
    _ id: String, _ title: String, _ summary: String, kind: Kind = .components,
    @ViewBuilder view: @escaping () -> Content
  ) {
    self.id = id
    self.title = title
    self.summary = summary
    self.kind = kind
    self.view = { AnyView(view()) }
  }
}

/// Everything the gallery shows. The catalogue (`catalogue/components.json`) names the page each
/// component is shown on; `pnpm lint:mobile-ui` fails when a page id listed there is not here.
public enum NessieGallery {
  public static let pages: [NessieGalleryPage] = [
    NessieGalleryPage("foundations", "Foundations", "Colour roles, type, spacing, radius, icons") {
      FoundationsPage()
    },
    NessieGalleryPage("actions", "Actions", "Buttons, links, icon buttons, menus") { ActionsPage() },
    NessieGalleryPage("marks", "Marks", "Pills, badges, chips, avatars") { MarksPage() },
    NessieGalleryPage("inputs", "Inputs", "Fields, selects, tabs, steppers, dates") { InputsPage() },
    NessieGalleryPage("lists", "Lists", "Sections and every kind of row") { ListsPage() },
    NessieGalleryPage("charts", "Charts and canvases", "Charts, calendars, spreadsheets, diagrams") {
      ChartsPage()
    },
    NessieGalleryPage("containers", "Containers", "Cards, notices, stats, steps, timelines") {
      ContainersPage()
    },
    NessieGalleryPage("states", "States and paging", "Empty, error, loading, load more, pager, saving") {
      StatesPage()
    },
    NessieGalleryPage("screens", "Bars and sheets", "Top bar, tab bar, bottom bar, sheet, select sheet") {
      ScreensPage()
    },
    NessieGalleryPage("conversation", "Conversation", "Messages, reactions, dividers, composer") {
      ConversationPage()
    },
    NessieGalleryPage(
      "example-list", "List with Load more", "Search, filters, rows, load more, pull to refresh",
      kind: .example
    ) { ListExample() },
    NessieGalleryPage(
      "example-table", "Records with a pager", "Data rows read one page at a time", kind: .example
    ) { TableExample() },
    NessieGalleryPage(
      "example-detail", "Detail", "Facts, status, history, the actions that finish it", kind: .example
    ) { DetailExample() },
    NessieGalleryPage("example-form", "Form", "Fields, validation, one primary action", kind: .example) {
      FormExample()
    },
    NessieGalleryPage(
      "example-email", "Email", "Edited in place: heading, growing text, signature, tools", kind: .example
    ) { EmailExample() },
    NessieGalleryPage(
      "example-settings", "Settings", "Grouped rows that save as they change", kind: .example
    ) { SettingsExample() },
    NessieGalleryPage(
      "example-conversation", "Conversation", "Transcript, earlier messages, composer", kind: .example
    ) { ConversationExample() },
    NessieGalleryPage(
      "example-chat-actions", "Chat actions & threads",
      "Inbox rows, message actions, reactions, replies, attachments, delivery states", kind: .example
    ) { ChatActionsExample() },
    NessieGalleryPage("example-workflow", "Workflow", "Move steps and connect outcomes", kind: .example) {
      WorkflowExample()
    },
    NessieGalleryPage("example-dashboard", "Dashboard", "Stats, progress, a short list", kind: .example) {
      DashboardExample()
    },
    NessieGalleryPage("example-setup", "Setup flow", "Steps, one decision per screen", kind: .example) {
      SetupExample()
    },
    NessieGalleryPage(
      "example-overlays", "Sheets and dialogs", "Sheet, select sheet, confirm, toast", kind: .example
    ) { OverlaysExample() },
    NessieGalleryPage(
      "example-overlay-states", "Open sheets & previews",
      "Open form sheet, owner picker, paginated attachment preview, toast", kind: .example
    ) { OverlayStatesExample() }
  ]
}

/// The gallery itself: a list of the pages, a light and dark switch, and each page behind a row.
public struct NessieGalleryView: View {
  @State private var isDark = false

  public init() {}

  private func rows(_ kind: NessieGalleryPage.Kind) -> some View {
    ForEach(NessieGallery.pages.filter { $0.kind == kind }) { page in
      NavigationLink(value: page.id) {
        NessieListRow(page.title, subtitle: page.summary, accessory: .chevron)
      }
      .buttonStyle(.nessiePressable)
    }
  }

  @ViewBuilder private func destination(_ id: String) -> some View {
    if let page = NessieGallery.pages.first(where: { $0.id == id }) {
      switch page.kind {
      case .components:
        NessieScreen(width: .full) { page.view() }.nessieTopBar(page.title)
      case .example:
        page.view()
      }
    }
  }

  public var body: some View {
    NavigationStack {
      NessieScreen(surface: .grouped) {
        NessieSection("Appearance") {
          NessieSwitchRow("Dark theme", icon: .moon, isOn: $isDark)
        }
        NessieSection("Components", footer: "Each specimen is labelled with the name to type.") {
          rows(.components)
        }
        NessieSection("Example screens", footer: "Whole screens built only from the library.") {
          rows(.example)
        }
      }
      .nessieTopBar("Nessie UI")
      .navigationDestination(for: String.self) { destination($0) }
    }
    .nessieTheme(isDark ? .dark : .light)
  }
}

// MARK: - Page furniture

/// What a specimen's button does: nothing. Passed by name where a content closure follows.
func noop() {}

/// A labelled specimen on a component page: the type name, a line on when to use it, and the thing itself.
struct Specimen<Content: View>: View {
  private let name: String
  private let note: String?
  private let bleeds: Bool
  private let content: Content

  /// `bleeds` lets rows and bars run edge to edge, as they do in a screen.
  init(_ name: String, _ note: String? = nil, bleeds: Bool = false, @ViewBuilder content: () -> Content) {
    self.name = name
    self.note = note
    self.bleeds = bleeds
    self.content = content()
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        Text(name).nessieText(.mono, .link)
        if let note { Text(note).nessieText(.caption, .inkSubtle) }
      }
      .padding(.horizontal, NessieSpace.s16)
      VStack(alignment: .leading, spacing: NessieSpace.s8) { content }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, bleeds ? NessieSpace.s0 : NessieSpace.s16)
    }
    .padding(.bottom, NessieSpace.s8)
  }
}

/// A row of specimens that wraps onto more lines.
struct Flow<Content: View>: View {
  private let content: Content

  init(@ViewBuilder content: () -> Content) { self.content = content() }

  var body: some View {
    FlowLayout(spacing: NessieSpace.s8) { content }
  }
}

private struct FlowLayout: Layout {
  let spacing: CGFloat

  func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
    place(subviews, width: proposal.width ?? .infinity).size
  }

  func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
    let frames = place(subviews, width: bounds.width).frames
    for (subview, frame) in zip(subviews, frames) {
      subview.place(
        at: CGPoint(x: bounds.minX + frame.minX, y: bounds.minY + frame.minY),
        proposal: ProposedViewSize(frame.size))
    }
  }

  private func place(_ subviews: Subviews, width: CGFloat) -> (size: CGSize, frames: [CGRect]) {
    var frames: [CGRect] = []
    var origin = CGPoint.zero
    var rowHeight: CGFloat = 0
    var widest: CGFloat = 0
    for subview in subviews {
      let size = subview.sizeThatFits(.unspecified)
      if origin.x > 0, origin.x + size.width > width {
        origin = CGPoint(x: 0, y: origin.y + rowHeight + spacing)
        rowHeight = 0
      }
      frames.append(CGRect(origin: origin, size: size))
      origin.x += size.width + spacing
      rowHeight = max(rowHeight, size.height)
      widest = max(widest, origin.x - spacing)
    }
    return (CGSize(width: widest, height: origin.y + rowHeight), frames)
  }
}

/// A framed stand-in for a phone screen, so a bar or a sheet can be shown inside a component page.
struct Frame<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  private let height: CGFloat
  private let content: Content

  init(height: CGFloat, @ViewBuilder content: () -> Content) {
    self.height = height
    self.content = content()
  }

  var body: some View {
    content
      .frame(maxWidth: .infinity)
      .frame(height: height, alignment: .top)
      .background(palette.surface)
      .clipShape(RoundedRectangle.nessie(NessieRadius.lg))
      .overlay {
        RoundedRectangle.nessie(NessieRadius.lg).strokeBorder(palette.border, lineWidth: NessieSize.borderWidth)
      }
      .padding(.horizontal, NessieSpace.s16)
  }
}
