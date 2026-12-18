import SwiftUI

public enum NessieSheetSize: Sendable {
  /// Half the screen, and the whole of it when pulled up. A short choice or a few fields.
  case medium
  /// The whole screen. A form, a long list, anything with a keyboard.
  case large

  var detents: Set<PresentationDetent> { self == .medium ? [.medium, .large] : [.large] }
}

/// What every presented sheet gets: the theme and words of the screen under it, and its detents.
private struct NessieSheetChrome: ViewModifier {
  let theme: NessieTheme
  let strings: NessieStrings
  let size: NessieSheetSize

  func body(content: Content) -> some View {
    content
      .environment(\.nessieStrings, strings)
      .nessieTheme(theme)
      .presentationDetents(size.detents)
      .presentationDragIndicator(.visible)
      .presentationBackground(theme.content.surface)
  }
}

/// The action in the header of a sheet that finishes it: “Add”, “Send”. A sheet that only shows or
/// picks something has none, and closes with Close.
public struct NessieSheetAction {
  public var title: String
  public var disabled: Bool
  public var isLoading: Bool
  public var action: () -> Void

  public init(_ title: String, disabled: Bool = false, isLoading: Bool = false, action: @escaping () -> Void) {
    self.title = title
    self.disabled = disabled
    self.isLoading = isLoading
    self.action = action
  }
}

/// The inside of a sheet: a header with its title and the way out, the content, and nothing else.
/// Present it with `nessieSheet`; use this directly only inside a presentation the host owns.
public struct NessieSheetScaffold<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let title: String
  private let subtitle: String?
  private let scrolls: Bool
  private let confirm: NessieSheetAction?
  private let onClose: () -> Void
  private let content: Content

  /// With a `confirm` action the leading button says Cancel; without one the trailing button says Close.
  public init(
    _ title: String, subtitle: String? = nil, scrolls: Bool = true, confirm: NessieSheetAction? = nil,
    onClose: @escaping () -> Void, @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.subtitle = subtitle
    self.scrolls = scrolls
    self.confirm = confirm
    self.onClose = onClose
    self.content = content()
  }

  private var header: some View {
    HStack(spacing: NessieSpace.s8) {
      if confirm != nil {
        NessieButton(strings.cancel, variant: .plain, size: .compact, action: onClose)
      }
      VStack(alignment: confirm == nil ? .leading : .center, spacing: NessieSpace.s0) {
        Text(title).nessieText(.heading, .ink).lineLimit(1).accessibilityAddTraits(.isHeader)
        if let subtitle, !subtitle.isEmpty { Text(subtitle).nessieText(.caption, .inkMuted).lineLimit(1) }
      }
      .frame(maxWidth: .infinity, alignment: confirm == nil ? .leading : .center)
      if let confirm {
        NessieButton(
          confirm.title, variant: .plain, size: .compact, isLoading: confirm.isLoading, action: confirm.action
        )
        .disabled(confirm.disabled)
      } else {
        NessieIconButton(.close, label: strings.close, variant: .tinted, size: .compact, action: onClose)
      }
    }
    .padding(.leading, confirm == nil ? NessieSpace.s16 : NessieSpace.s8)
    .padding(.trailing, NessieSpace.s8)
    .frame(height: NessieSize.sheetHeaderHeight)
  }

  public var body: some View {
    VStack(spacing: NessieSpace.s0) {
      header
      NessieDivider()
      if scrolls {
        ScrollView {
          VStack(alignment: .leading, spacing: NessieSpace.s16) { content }
            .frame(maxWidth: NessieSize.readableWidth, alignment: .leading)
            .frame(maxWidth: .infinity)
            .padding(.vertical, NessieSpace.s16)
        }
        .scrollDismissesKeyboard(.interactively)
      } else {
        content.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
      }
    }
    .background(palette.surface.ignoresSafeArea())
  }
}

private struct NessieSheetModifier<SheetContent: View>: ViewModifier {
  @Environment(\.nessieTheme) private var theme
  @Environment(\.nessieStrings) private var strings
  @Binding var isPresented: Bool
  let title: String
  let subtitle: String?
  let size: NessieSheetSize
  let scrolls: Bool
  let confirm: NessieSheetAction?
  let sheetContent: () -> SheetContent

  func body(content: Content) -> some View {
    content.sheet(isPresented: $isPresented) {
      NessieSheetScaffold(
        title, subtitle: subtitle, scrolls: scrolls, confirm: confirm, onClose: { isPresented = false },
        content: sheetContent
      )
      .modifier(NessieSheetChrome(theme: theme, strings: strings, size: size))
      .interactiveDismissDisabled(confirm?.isLoading ?? false)
    }
  }
}

private struct NessieSelectSheetModifier<Value: Hashable>: ViewModifier {
  @Environment(\.nessieTheme) private var theme
  @Environment(\.nessieStrings) private var strings
  @Binding var isPresented: Bool
  let sheet: () -> NessieSelectSheet<Value>

  func body(content: Content) -> some View {
    content.sheet(isPresented: $isPresented) {
      sheet().modifier(NessieSheetChrome(theme: theme, strings: strings, size: .medium))
    }
  }
}

extension View {
  /// Presents a sheet over this screen for a short task that returns here: pick, add, confirm, read.
  /// Anything a person may want to link to, or come back to, is a screen instead.
  public func nessieSheet<SheetContent: View>(
    _ title: String, isPresented: Binding<Bool>, subtitle: String? = nil, size: NessieSheetSize = .medium,
    scrolls: Bool = true, confirm: NessieSheetAction? = nil,
    @ViewBuilder content: @escaping () -> SheetContent
  ) -> some View {
    modifier(
      NessieSheetModifier(
        isPresented: isPresented, title: title, subtitle: subtitle, size: size, scrolls: scrolls,
        confirm: confirm, sheetContent: content))
  }

  /// Presents a `NessieSelectSheet` that picks one of a long list and closes when a choice is made.
  public func nessieSelectSheet<Value: Hashable>(
    _ title: String, isPresented: Binding<Bool>, options: [NessieOption<Value>], selection: Binding<Value?>,
    emptyTitle: String
  ) -> some View {
    modifier(
      NessieSelectSheetModifier(isPresented: isPresented) {
        NessieSelectSheet(
          title, options: options, selection: selection, emptyTitle: emptyTitle,
          onClose: { isPresented.wrappedValue = false })
      })
  }

  /// Presents a `NessieSelectSheet` that picks any number of a long list and closes with Done.
  public func nessieSelectSheet<Value: Hashable>(
    _ title: String, isPresented: Binding<Bool>, options: [NessieOption<Value>], selection: Binding<Set<Value>>,
    emptyTitle: String
  ) -> some View {
    modifier(
      NessieSelectSheetModifier(isPresented: isPresented) {
        NessieSelectSheet(
          title, options: options, selection: selection, emptyTitle: emptyTitle,
          onClose: { isPresented.wrappedValue = false })
      })
  }

  /// Asks before something that cannot be taken back, in the system’s dialog. The confirming button
  /// names the act (“Delete ticket”), never “OK”.
  public func nessieConfirm(
    _ title: String, isPresented: Binding<Bool>, message: String? = nil, confirmTitle: String,
    cancelTitle: String, destructive: Bool = true, onConfirm: @escaping () -> Void
  ) -> some View {
    alert(title, isPresented: isPresented) {
      Button(confirmTitle, role: destructive ? .destructive : nil, action: onConfirm)
      Button(cancelTitle, role: .cancel) {}
    } message: {
      if let message { Text(message) }
    }
  }

  /// Offers a few ways to go on from one tap, in the system’s action sheet.
  public func nessieActions(
    _ title: String, isPresented: Binding<Bool>, items: [NessieMenuItem], cancelTitle: String
  ) -> some View {
    confirmationDialog(title, isPresented: isPresented, titleVisibility: .visible) {
      ForEach(items) { item in
        Button(item.title, role: item.destructive ? .destructive : nil, action: item.action)
          .disabled(item.disabled)
      }
      Button(cancelTitle, role: .cancel) {}
    }
  }
}

/// Picks from a long list in a sheet, with search. One choice closes the sheet; several stay open
/// until Done. For a handful of fixed choices use `NessieSelect`. Present it with `nessieSelectSheet`.
public struct NessieSelectSheet<Value: Hashable>: View {
  @Environment(\.nessieStrings) private var strings
  @State private var query = ""
  private let title: String
  private let options: [NessieOption<Value>]
  private let selected: Set<Value>
  private let allowsMultiple: Bool
  private let emptyTitle: String
  private let onToggle: (Value) -> Void
  private let onClose: () -> Void

  /// One choice. `emptyTitle` is what the list says when the search matches nothing.
  public init(
    _ title: String, options: [NessieOption<Value>], selection: Binding<Value?>, emptyTitle: String,
    onClose: @escaping () -> Void
  ) {
    self.title = title
    self.options = options
    self.selected = selection.wrappedValue.map { [$0] } ?? []
    self.allowsMultiple = false
    self.emptyTitle = emptyTitle
    self.onToggle = { value in
      selection.wrappedValue = value
      onClose()
    }
    self.onClose = onClose
  }

  /// Several choices.
  public init(
    _ title: String, options: [NessieOption<Value>], selection: Binding<Set<Value>>, emptyTitle: String,
    onClose: @escaping () -> Void
  ) {
    self.title = title
    self.options = options
    self.selected = selection.wrappedValue
    self.allowsMultiple = true
    self.emptyTitle = emptyTitle
    self.onToggle = { value in
      if selection.wrappedValue.contains(value) {
        selection.wrappedValue.remove(value)
      } else {
        selection.wrappedValue.insert(value)
      }
    }
    self.onClose = onClose
  }

  private var matches: [NessieOption<Value>] {
    let needle = query.trimmingCharacters(in: .whitespaces)
    guard !needle.isEmpty else { return options }
    return options.filter {
      $0.title.localizedCaseInsensitiveContains(needle)
        || ($0.detail?.localizedCaseInsensitiveContains(needle) ?? false)
    }
  }

  public var body: some View {
    NessieSheetScaffold(
      title, scrolls: false,
      confirm: allowsMultiple ? NessieSheetAction(strings.done, action: onClose) : nil, onClose: onClose
    ) {
      VStack(spacing: NessieSpace.s0) {
        if options.count > 8 {
          NessieSearchField(text: $query, placeholder: strings.search)
            .padding(.horizontal, NessieSpace.s16)
            .padding(.vertical, NessieSpace.s8)
        }
        if matches.isEmpty {
          NessieEmptyState(emptyTitle, icon: .search)
        } else {
          ScrollView {
            NessieSection(style: .plain) {
              ForEach(matches) { option in
                NessieChoiceRow(
                  option.title, detail: option.detail, kind: allowsMultiple ? .multiple : .single,
                  isSelected: selected.contains(option.value)
                ) {
                  onToggle(option.value)
                }
              }
            }
          }
          .scrollDismissesKeyboard(.interactively)
        }
      }
    }
  }
}
