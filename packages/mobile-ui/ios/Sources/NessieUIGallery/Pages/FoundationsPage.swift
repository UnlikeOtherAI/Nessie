import NessieUI
import SwiftUI

struct FoundationsPage: View {
  @Environment(\.nessieTheme) private var theme

  private func swatches(_ scope: NessieScope) -> some View {
    let palette = theme.palette(scope)
    let columns = Array(repeating: GridItem(.flexible(), spacing: NessieSpace.s8), count: 3)
    return LazyVGrid(columns: columns, alignment: .leading, spacing: NessieSpace.s8) {
      ForEach(NessieColorRole.allCases, id: \.self) { role in
        VStack(alignment: .leading, spacing: NessieSpace.s4) {
          RoundedRectangle.nessie(NessieRadius.md).fill(palette[role])
            .frame(height: NessieSize.controlCompact)
            .overlay {
              RoundedRectangle.nessie(NessieRadius.md)
                .strokeBorder(theme.content.border, lineWidth: NessieSize.borderWidth)
            }
          Text(role.rawValue).nessieText(.micro, .inkMuted).lineLimit(1).minimumScaleFactor(0.7)
        }
      }
    }
  }

  private var spacing: [(String, CGFloat)] {
    [
      ("s2", NessieSpace.s2), ("s4", NessieSpace.s4), ("s6", NessieSpace.s6), ("s8", NessieSpace.s8),
      ("s12", NessieSpace.s12), ("s16", NessieSpace.s16), ("s20", NessieSpace.s20), ("s24", NessieSpace.s24),
      ("s32", NessieSpace.s32), ("s40", NessieSpace.s40)
    ]
  }

  private var radii: [(String, CGFloat)] {
    [
      ("xs", NessieRadius.xs), ("sm", NessieRadius.sm), ("md", NessieRadius.md), ("lg", NessieRadius.lg),
      ("xl", NessieRadius.xl), ("xxl", NessieRadius.xxl)
    ]
  }

  var body: some View {
    Specimen("NessiePalette · content", "The work surface. Read a role, never a hex value.") {
      swatches(.content)
    }
    Specimen("NessiePalette · navigation", "Menus and section lists.") { swatches(.navigation) }
    Specimen("NessiePalette · bar", "Top bars and tab bars.") { swatches(.bar) }
    Specimen("NessieTextStyle", ".nessieText(style, role). Sizes follow the reader’s text size.") {
      ForEach(NessieTextStyle.allCases, id: \.self) { style in
        Text("\(style.rawValue) · The quick brown fox").nessieText(style, .ink)
      }
    }
    Specimen("NessieRichText") { RichTextSample() }
    Specimen("NessieSpace", "Padding and gaps.") {
      ForEach(spacing, id: \.0) { name, value in
        HStack(spacing: NessieSpace.s12) {
          Text(name).nessieText(.mono, .inkMuted).frame(width: NessieSize.avatarLg, alignment: .leading)
          Rectangle().fill(theme.content.accent).frame(width: value, height: NessieSpace.s12)
        }
      }
    }
    Specimen("NessieRadius") {
      Flow {
        ForEach(radii, id: \.0) { name, value in
          Text(name).nessieText(.mono, .inkMuted)
            .frame(width: NessieSize.fab, height: NessieSize.fab)
            .background(theme.content.surfaceRaised, in: RoundedRectangle.nessie(value))
        }
      }
    }
    Specimen("NessieElevation", "Only things that float take a shadow.") {
      HStack(spacing: NessieSpace.s24) {
        ForEach(["raised", "floating", "modal"], id: \.self) { name in
          Text(name).nessieText(.caption, .inkMuted)
            .frame(width: NessieSize.avatarXxl, height: NessieSize.fab)
            .background(theme.content.surface, in: RoundedRectangle.nessie(NessieRadius.lg))
            .nessieElevation(name == "raised" ? .raised : name == "floating" ? .floating : .modal)
        }
      }
      .padding(.vertical, NessieSpace.s12)
    }
    Specimen("nessieScope", "The same views drawn with another scope’s palette.") {
      ForEach(NessieScope.allCases, id: \.self) { scope in
        ScopeSample(name: scope.rawValue).nessieScope(scope)
      }
    }
    Specimen(".nessiePressable · .nessieFade", "Press feedback for a tappable area that is not a NessieButton.") {
      Button(action: noop) {
        Text("Highlights like a row").nessieText(.body, .ink)
          .frame(maxWidth: .infinity, minHeight: NessieSize.rowMinHeight, alignment: .leading)
      }
      .buttonStyle(.nessiePressable)
      Button(action: noop) { Text("Fades like an icon or a link").nessieText(.body, .link) }
        .buttonStyle(.nessieFade)
    }
    Specimen("NessieIcon", "\(NessieIconName.allCases.count) names, each with a symbol on both platforms.") {
      LazyVGrid(columns: Array(repeating: GridItem(.flexible()), count: 5), spacing: NessieSpace.s12) {
        ForEach(NessieIconName.allCases, id: \.self) { name in
          VStack(spacing: NessieSpace.s4) {
            NessieIcon(name, size: .lg, role: .ink)
            Text(name.rawValue).nessieText(.micro, .inkSubtle).lineLimit(1).minimumScaleFactor(0.6)
          }
        }
      }
    }
  }
}

/// A few views on a scope's own surface, to show what `nessieScope` changes.
private struct ScopeSample: View {
  @Environment(\.nessiePalette) private var palette
  let name: String

  var body: some View {
    HStack(spacing: NessieSpace.s12) {
      NessieIcon(.folder, size: .lg, role: .inkMuted)
      Text(name).nessieText(.bodyStrong, .ink)
      Spacer(minLength: NessieSpace.s8)
      NessiePill("Active", tone: .accent)
    }
    .padding(NessieSpace.s12)
    .background(palette.surface, in: RoundedRectangle.nessie(NessieRadius.md))
    .overlay {
      RoundedRectangle.nessie(NessieRadius.md).strokeBorder(palette.border, lineWidth: NessieSize.borderWidth)
    }
  }
}

struct RichTextSample: View {
  var body: some View {
    NessieRichText([
      NessieRichRun("Open the "),
      NessieRichRun("example site", target: URL(string: "https://example.com")),
      NessieRichRun(" and review the "),
      NessieRichRun("draft", bold: true),
      NessieRichRun(" before running "),
      NessieRichRun("preview", code: true),
      NessieRichRun(".")
    ])
    .nessieText(.body, .ink)
  }
}
