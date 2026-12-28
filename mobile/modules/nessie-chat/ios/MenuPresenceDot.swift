import SwiftUI

/// The two strokes the web's away and unknown marks are drawn with, on a 10-point grid.
private struct PresenceMark: Shape {
  let away: Bool
  func path(in rect: CGRect) -> Path {
    func point(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
      CGPoint(x: rect.minX + rect.width * x / 10, y: rect.minY + rect.height * y / 10)
    }
    var path = Path()
    if away {
      path.move(to: point(3, 3.4))
      path.addLine(to: point(7, 3.4))
      path.addLine(to: point(3, 6.6))
      path.addLine(to: point(7, 6.6))
    } else {
      path.move(to: point(5, 2.5))
      path.addLine(to: point(5, 5.7))
      path.move(to: point(5, 7.5))
      path.addLine(to: point(5.01, 7.5))
    }
    return path
  }
}

/// The dot on a row's picture, drawn as the web's `PresenceBadge` draws it: solid green online,
/// amber with a mark away, a hollow ring offline, a solid red dot for the computer of a local
/// agent that does not answer, and a muted mark where nobody knows. Its fills come from the
/// list's own palette, so each theme keeps its own green, amber and red.
struct MenuPresenceDot: View {
  @EnvironmentObject private var palette: ChatPalette
  let state: String
  private let size: CGFloat = 10
  private var mark: some View {
    let away = state == "away"
    let ink = away ? ChatPalette.readableInk(on: palette.presence(state, onList: true)) : palette.muted
    return PresenceMark(away: away)
      .stroke(ink, style: StrokeStyle(lineWidth: 1.5, lineCap: .round, lineJoin: .round))
      .frame(width: size * 0.66, height: size * 0.66)
  }
  var body: some View {
    ZStack {
      switch state {
      case "online", "active", "unavailable", "computer-offline":
        Circle().fill(palette.presence(state, onList: true))
      case "away":
        Circle().fill(palette.presence(state, onList: true))
        mark
      case "offline":
        Circle().fill(palette.list)
        Circle().strokeBorder(palette.muted, lineWidth: 1.5)
      default:
        Circle().fill(palette.color("navControlSurface", default: palette.muted.opacity(0.2)))
        Circle().strokeBorder(palette.muted, lineWidth: 1.5)
        mark
      }
    }
    .frame(width: size, height: size)
    // The separating ring takes the colour of the list the dot sits on.
    .padding(1.5).background(palette.list, in: Circle())
    .accessibilityHidden(true)
  }
}
