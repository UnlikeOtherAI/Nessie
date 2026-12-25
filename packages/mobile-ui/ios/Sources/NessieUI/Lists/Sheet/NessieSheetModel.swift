import SwiftUI

/// The line along one side of a cell.
public struct NessieSheetEdge: Hashable, Sendable {
  public enum Style: String, CaseIterable, Sendable { case thin, medium, thick, double, dotted }

  public var style: Style
  /// Nil draws it in the colour of the text.
  public var color: Color?

  public init(_ style: Style = .thin, color: Color? = nil) {
    self.style = style
    self.color = color
  }
}

/// How a cell looks. What is left out follows the theme.
public struct NessieSheetLook: Hashable, Sendable {
  public enum Side: String, CaseIterable, Sendable { case leading, center, trailing }
  public enum Level: String, CaseIterable, Sendable { case top, middle, bottom }

  public var bold = false
  public var italic = false
  public var underline = false
  public var strike = false
  /// The size of the text against the ordinary size of the sheet.
  public var textScale: CGFloat = 1
  public var ink: Color?
  public var fill: Color?
  /// Nil puts words at the start, numbers at the end and answers of yes or no in the middle.
  public var side: Side?
  public var level = Level.bottom
  public var wraps = false
  public var top: NessieSheetEdge?
  public var right: NessieSheetEdge?
  public var bottom: NessieSheetEdge?
  public var left: NessieSheetEdge?

  public init() {}
}

/// What one cell shows. Empty cells need none, unless they have a look of their own.
public struct NessieSheetValue: Equatable, Sendable {
  /// `choice` is one of a fixed set of words, drawn as a small label. `check` is a box, ticked or not, whose
  /// text is only spoken. `link` leads somewhere.
  public enum Kind: String, CaseIterable, Sendable { case text, number, boolean, error, choice, check, link }

  public var text: String
  public var kind: Kind
  /// The formula behind the value, for whoever hears the cell instead of seeing it.
  public var formula: String?
  public var look: NessieSheetLook
  /// One of the results of a search, or a value that has just changed.
  public var isMarked: Bool
  /// Typed here and not confirmed yet. It is drawn lighter.
  public var isPending: Bool
  /// Whether a `check` is ticked.
  public var isOn: Bool

  public init(
    _ text: String, kind: Kind = .text, formula: String? = nil, look: NessieSheetLook = NessieSheetLook(),
    isMarked: Bool = false, isPending: Bool = false, isOn: Bool = false
  ) {
    self.text = text
    self.kind = kind
    self.formula = formula
    self.look = look
    self.isMarked = isMarked
    self.isPending = isPending
    self.isOn = isOn
  }
}

/// Someone else in the same sheet: what they have selected and what they are typing.
public struct NessieSheetPerson: Identifiable, Equatable, Sendable {
  public let id: String
  public var name: String
  public var color: Color
  public var range: NessieSheetRange
  public var draft: String?

  public init(id: String, name: String, color: Color, range: NessieSheetRange, draft: String? = nil) {
    self.id = id
    self.name = name
    self.color = color
    self.range = range
    self.draft = draft
  }
}

/// The words of the grid and of its formula line. The host gives them in the reader's language.
public struct NessieSheetLabels: Equatable, Sendable {
  /// Spoken for a cell with nothing in it.
  public var empty: String
  public var row: String
  public var column: String
  public var all: String
  public var formula: String
  /// Placeholder and spoken name of the field that holds a cell's content.
  public var content: String
  public var confirm: String
  public var cancel: String
  public var extendUp: String
  public var extendDown: String
  public var extendLeft: String
  public var extendRight: String

  public init(
    empty: String, row: String, column: String, all: String, formula: String, content: String,
    confirm: String, cancel: String, extendUp: String, extendDown: String, extendLeft: String, extendRight: String
  ) {
    self.empty = empty
    self.row = row
    self.column = column
    self.all = all
    self.formula = formula
    self.content = content
    self.confirm = confirm
    self.cancel = cancel
    self.extendUp = extendUp
    self.extendDown = extendDown
    self.extendLeft = extendLeft
    self.extendRight = extendRight
  }
}
