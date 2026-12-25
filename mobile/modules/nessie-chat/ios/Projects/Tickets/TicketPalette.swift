import NessieUI
import SwiftUI

/// The twelve colours a label, a ticket type or a field option may wear (`LABEL_PALETTE`), each with
/// the id its name is kept under. A colour here is data on the row, not a theme token: the same
/// carve-out the web makes, so it is painted from the record and never chosen by the screen.
enum TicketColour {
  static let palette: [(id: String, hex: String)] = [
    ("grey", "#6b7280"), ("red", "#ef4444"), ("orange", "#f97316"), ("amber", "#f59e0b"),
    ("yellow", "#eab308"), ("green", "#22c55e"), ("teal", "#14b8a6"), ("blue", "#3b82f6"),
    ("indigo", "#6366f1"), ("violet", "#8b5cf6"), ("pink", "#ec4899"), ("brown", "#a16207"),
  ]

  /// The colour a new label starts with when none was chosen.
  static let fallback = palette.first?.hex ?? "#6b7280"

  /// What a colour is called: one of the palette's names, else the hex itself.
  static func name(_ hex: String) -> String {
    let lower = hex.lowercased()
    if let id = palette.first(where: { $0.hex == lower })?.id {
      return ticketsText("common.colourNames." + id)
    }
    return lower
  }

  /// `#rrggbb` in lower case, the one form the server accepts; nil for anything else.
  static func normalised(_ typed: String) -> String? {
    var text = typed.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    if !text.hasPrefix("#") { text = "#" + text }
    let digits = text.dropFirst()
    guard digits.count == 6, digits.allSatisfy(\.isHexDigit) else { return nil }
    return text
  }

  static func colour(_ hex: String) -> Color {
    let valid = normalised(hex) ?? fallback
    guard let value = UInt64(valid.dropFirst(), radix: 16) else {
      return Color(.sRGB, red: 0.42, green: 0.45, blue: 0.5)
    }
    return Color(.sRGB, red: Double((value >> 16) & 0xff) / 255, green: Double((value >> 8) & 0xff) / 255,
                 blue: Double(value & 0xff) / 255)
  }
}

/// A small disc in a record's own colour: a label's, a type's, a field option's.
struct TicketColourDot: View {
  let hex: String

  var body: some View {
    Circle().fill(TicketColour.colour(hex))
      .frame(width: NessieSize.dot, height: NessieSize.dot)
      .accessibilityHidden(true)
  }
}

/// One colour of the palette in the colour sheet: its swatch, its name, and a mark when it is chosen.
private struct TicketColourRow: View {
  let colour: (id: String, hex: String)
  let isSelected: Bool
  let action: () -> Void

  var body: some View {
    Button(action: action) {
      NessieRowLayout {
        TicketColourDot(hex: colour.hex)
      } content: {
        Text(ticketsText("common.colourNames." + colour.id)).nessieText(.body, .ink)
      } trailing: {
        if isSelected { NessieIcon(.check, size: .sm, role: .accent) }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessiePressable)
    .accessibilityAddTraits(isSelected ? .isSelected : [])
  }
}

/// The palette, one tap each, and any other colour below it, saved once it is the one wanted.
struct TicketColourSheet: View {
  let title: String
  let current: String
  let choose: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var picked: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        ForEach(TicketColour.palette, id: \.hex) { colour in
          TicketColourRow(colour: colour, isSelected: colour.hex == current.lowercased()) {
            choose(colour.hex)
            dismiss()
          }
        }
      }
      NessieColorPicker(title, value: picked ?? current) { picked = $0 }
        .nessiePageMargin()
      NessieButton(projectsText("common.save"), variant: .secondary, fullWidth: true, action: apply)
        .disabled(picked == nil)
        .nessiePageMargin()
    }
  }

  private func apply() {
    guard let picked else { return }
    choose(picked)
    dismiss()
  }
}
