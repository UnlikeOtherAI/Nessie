import SwiftUI

/// How a product's components are shaped, beside its colours. The defaults are Nessie's own; a product
/// with a design of its own passes another in its theme. Components read it; a screen never does.
public struct NessieLook: Equatable {
  /// The corner of a card, a notice and a picture.
  public var cardRadius = NessieRadius.lg
  /// The corner of a button and a field.
  public var controlRadius = NessieRadius.md
  /// The corner of a message's bubble.
  public var bubbleRadius = NessieRadius.xl
  /// The gap between the page's edge and what stands on it.
  public var margin = NessieSpace.s16
  /// Groups of rows lie on the page itself under a heading, with no card around them; fields and
  /// second buttons are filled and have no border; a chosen chip is filled with ink; messages stand
  /// in bubbles; and a person is one letter in their own colour.
  public var isOpen = false
  /// The type roles this product sets differently.
  public var fonts: [NessieTextStyle: Font] = [:]
  /// Each person's own colour, by name. A name that is missing gets the tint made from it.
  public var people: [String: Color] = [:]

  public init() {}
}

extension EnvironmentValues {
  /// The look of the theme in force.
  public var nessieLook: NessieLook { nessieTheme.look }
}

private struct NessiePageMargin: ViewModifier {
  @Environment(\.nessieLook) private var look

  func body(content: Content) -> some View { content.padding(.horizontal, look.margin) }
}

extension View {
  /// Insets a block of a screen to the page margin. Sections and cards do this themselves.
  public func nessiePageMargin() -> some View { modifier(NessiePageMargin())._trait(NessieOwnMarginKey.self, true) }
}
