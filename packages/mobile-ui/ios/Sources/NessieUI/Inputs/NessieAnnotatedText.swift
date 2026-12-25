import SwiftUI
import UIKit

/// A passage of a text that something hangs on, such as a note. Ranges count UTF-16 units of the runs' text.
public struct NessieTextMark: Equatable, Identifiable {
  public let id: String
  let range: NSRange
  let label: String
  let isQuiet: Bool

  /// `label` says what opens: "View note". `isQuiet` is for a mark that needs nothing any more.
  public init(id: String, range: NSRange, label: String, isQuiet: Bool = false) {
    self.id = id
    self.range = range
    self.label = label
    self.isQuiet = isQuiet
  }
}

/// What a person can do with the words they selected.
public struct NessieSelectionAction {
  let title: String
  let action: (NSRange) -> Void

  public init(_ title: String, action: @escaping (NSRange) -> Void) {
    self.title = title
    self.action = action
  }
}

/// A line of running text to read, with passages marked in it. A tap on a mark opens it, a tap on a link follows
/// the link, and the menu of selected words has `selectionAction` and the marks they touch. A screen reader finds
/// the marks and the action, for the whole line, among the actions of the text.
public struct NessieAnnotatedText: View {
  private let runs: [NessieRichRun]
  private let marks: [NessieTextMark]
  private let style: NessieTextStyle
  private let isHeading: Bool
  private let selectionAction: NessieSelectionAction?
  private let onOpen: (String) -> Void

  public init(
    _ runs: [NessieRichRun], marks: [NessieTextMark], style: NessieTextStyle = .body, isHeading: Bool = false,
    selectionAction: NessieSelectionAction? = nil, onOpen: @escaping (String) -> Void
  ) {
    self.runs = runs
    self.marks = marks
    self.style = style
    self.isHeading = isHeading
    self.selectionAction = selectionAction
    self.onOpen = onOpen
  }

  public var body: some View {
    AnnotatedTextView(
      runs: runs, marks: marks, style: style, isHeading: isHeading, selectionAction: selectionAction, onOpen: onOpen)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

extension NSRange {
  /// The part of the range that lies in a text of `length` characters. Nil when nothing of it does.
  func within(_ length: Int) -> NSRange? {
    let start = Swift.min(Swift.max(0, location), length)
    let end = Swift.min(Swift.max(start, location + self.length), length)
    return end > start ? NSRange(location: start, length: end - start) : nil
  }
}

/// Marks are links to the text view, so a tap and a screen reader find them as they find any link.
private let markScheme = "nessie-mark"

private struct AnnotatedTextView: UIViewRepresentable {
  let runs: [NessieRichRun]
  let marks: [NessieTextMark]
  let style: NessieTextStyle
  let isHeading: Bool
  let selectionAction: NessieSelectionAction?
  let onOpen: (String) -> Void

  func makeCoordinator() -> Coordinator { Coordinator(self) }

  func makeUIView(context: Context) -> UITextView {
    let view = UITextView.nessieGrowing()
    view.isEditable = false
    // The runs already say what a link looks like, and a mark does not look like one.
    view.linkTextAttributes = [:]
    view.delegate = context.coordinator
    if isHeading { view.accessibilityTraits.insert(.header) }
    return view
  }

  func updateUIView(_ view: UITextView, context: Context) {
    context.coordinator.parent = self
    context.coordinator.openURL = context.environment.openURL
    view.nessieTextSize(context.environment.dynamicTypeSize)
    context.coordinator.show(
      StyledText(
        runs: runs, style: style, palette: context.environment.nessiePalette,
        size: context.environment.dynamicTypeSize),
      in: view)
  }

  func sizeThatFits(_ proposal: ProposedViewSize, uiView: UITextView, context: Context) -> CGSize? {
    if let size = uiView.nessieSize(proposal) { return size }
    // A column of a table asks how wide the text would like to be.
    let most = CGFloat.greatestFiniteMagnitude
    let natural = uiView.sizeThatFits(CGSize(width: most, height: most))
    return CGSize(width: natural.width.rounded(.up), height: natural.height.rounded(.up))
  }

  static func dismantleUIView(_ view: UITextView, coordinator: Coordinator) { view.delegate = nil }

  @MainActor final class Coordinator: NSObject, UITextViewDelegate {
    var parent: AnnotatedTextView
    var openURL: OpenURLAction?
    private var drawn: StyledText?
    private var marked: [NessieTextMark] = []

    init(_ parent: AnnotatedTextView) { self.parent = parent }

    func show(_ text: StyledText, in view: UITextView) {
      view.accessibilityCustomActions = actions(text.runs.words)
      // The same text again would drop the words a person is selecting.
      guard text != drawn || marked != parent.marks else { return }
      let shown = text.runs.attributed(text.style, palette: text.palette, size: text.size)
      let length = shown.length
      var start = 0
      for run in text.runs {
        let range = NSRange(location: start, length: run.text.utf16.count)
        if let target = run.target { shown.addAttribute(.link, value: target, range: range) }
        start += range.length
      }
      for (index, mark) in parent.marks.enumerated() {
        guard let range = mark.range.within(length) else { continue }
        let palette = text.palette
        shown.addAttributes([
          .backgroundColor: UIColor(mark.isQuiet ? palette.surfacePressed : palette.accentSoft),
          .underlineStyle: NSUnderlineStyle.thick.rawValue,
          .underlineColor: UIColor(mark.isQuiet ? palette.inkSubtle : palette.accent)
        ], range: range)
        // A link inside the mark still leads where it leads. The menu of the selected words opens the mark there.
        shown.enumerateAttribute(.link, in: range) { link, part, _ in
          if link == nil, let address = URL(string: "\(markScheme):\(index)") {
            shown.addAttribute(.link, value: address, range: part)
          }
        }
      }
      view.attributedText = shown
      drawn = text
      marked = parent.marks
    }

    private func actions(_ words: String) -> [UIAccessibilityCustomAction] {
      let length = words.utf16.count
      var actions = parent.marks.compactMap { mark -> UIAccessibilityCustomAction? in
        guard let range = mark.range.within(length) else { return nil }
        let passage = (words as NSString).substring(with: range)
        return UIAccessibilityCustomAction(name: mark.label + ": " + passage) { [weak self] _ in
          self?.parent.onOpen(mark.id)
          return true
        }
      }
      if let offered = parent.selectionAction, length > 0 {
        actions.append(UIAccessibilityCustomAction(name: offered.title) { _ in
          offered.action(NSRange(location: 0, length: length))
          return true
        })
      }
      return actions
    }

    func textView(
      _ textView: UITextView, editMenuForTextIn range: NSRange, suggestedActions: [UIMenuElement]
    ) -> UIMenu? {
      let words = (textView.text as NSString).substring(with: range)
      var offered: [UIMenuElement] = parent.marks
        .filter { NSIntersectionRange($0.range, range).length > 0 }
        .map { mark in UIAction(title: mark.label) { [weak self] _ in self?.parent.onOpen(mark.id) } }
      if let action = parent.selectionAction, !words.allSatisfy(\.isWhitespace) {
        offered.insert(UIAction(title: action.title) { [weak textView] _ in
          textView?.selectedRange = NSRange(location: range.location, length: 0)
          action.action(range)
        }, at: 0)
      }
      return UIMenu(children: offered + suggestedActions)
    }

    func textView(
      _ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction
    ) -> UIAction? {
      guard case .link(let address) = textItem.content else { return defaultAction }
      return UIAction { [weak self] _ in self?.follow(address) }
    }

    func textView(
      _ textView: UITextView, menuConfigurationFor textItem: UITextItem, defaultMenu: UIMenu
    ) -> UITextItem.MenuConfiguration? {
      // Only a web address has something to preview and to copy.
      guard case .link(let address) = textItem.content, address.scheme?.hasPrefix("http") == true else { return nil }
      return UITextItem.MenuConfiguration(menu: defaultMenu)
    }

    private func follow(_ address: URL) {
      guard address.scheme == markScheme else {
        openURL?(address)
        return
      }
      let index = Int(address.absoluteString.dropFirst(markScheme.count + 1)) ?? -1
      if marked.indices.contains(index) { parent.onOpen(marked[index].id) }
    }
  }
}
