import SwiftUI

/// One thing a screen reader stops at: words, a heading, a picture, or something that can be pressed.
struct DrawnSpot: Identifiable, Equatable {
  let id: Int
  let frame: CGRect
  let label: String
  var level: Int?
  var role: DrawnRole?
  var action: String?

  /// Everything to stop at, in reading order: what lies over the page comes first.
  static func read(_ scene: DrawnScene) -> [DrawnSpot] {
    var spots: [DrawnSpot] = []
    func add(_ frame: CGRect, _ label: String, _ level: Int?, _ role: DrawnRole?, _ action: String?) {
      guard !label.isEmpty, frame.width > 0, frame.height > 0 else { return }
      spots.append(DrawnSpot(
        id: spots.count, frame: frame, label: label, level: level, role: role, action: action))
    }
    func look(_ place: DrawnPlace, _ level: Int?, pressed: Bool) {
      let box = place.box
      guard box.silent != true else { return }
      let level = box.level ?? level
      if let action = box.action { add(place.frame, box.spoken, level, box.role ?? .button, action) }
      let spoken = pressed || box.action != nil
      if box.runs != nil {
        if !spoken { add(place.frame, box.spoken, level, box.role, nil) }
        guard box.runs?.contains(where: { $0.action != nil }) == true else { return }
        let inside = DrawnPainter.inside(place.frame, place.chrome(place.frame.width))
        for link in DrawnLines(box, width: inside.width).links {
          add(link.frame.offsetBy(dx: inside.minX, dy: inside.minY), link.words, nil, .link, link.action)
        }
      } else if let label = box.label, !label.isEmpty, !spoken, box.role == .image {
        add(place.frame, label, nil, .image, nil)
      }
      for child in place.children { look(child, level, pressed: spoken) }
    }
    for layer in scene.layers.reversed() { look(layer, nil, pressed: false) }
    look(scene.root, nil, pressed: false)
    return spots
  }

  var traits: AccessibilityTraits {
    switch role {
    case .link: return .isLink
    case .button, .field: return .isButton
    case .image: return .isImage
    default: return level == nil ? .isStaticText : .isHeader
    }
  }
}

/// Clear places over a drawn page that VoiceOver reads and presses.
struct DrawnSpots: View {
  let spots: [DrawnSpot]
  let viewport: WorkflowViewport
  let act: ((String) -> Void)?

  var body: some View {
    ZStack(alignment: .topLeading) {
      Color.clear
      ForEach(spots) { spot in
        Color.clear
          .frame(width: max(1, spot.frame.width * viewport.zoom), height: max(1, spot.frame.height * viewport.zoom))
          .accessibilityElement()
          .accessibilityLabel(spot.label)
          .accessibilityAddTraits(spot.traits)
          .modifier(DrawnPress(spot: spot, act: act))
          .offset(x: spot.frame.minX * viewport.zoom + viewport.offset.x,
                  y: spot.frame.minY * viewport.zoom + viewport.offset.y)
      }
    }
    .allowsHitTesting(false)
  }
}

private struct DrawnPress: ViewModifier {
  let spot: DrawnSpot
  let act: ((String) -> Void)?

  func body(content: Content) -> some View {
    if let action = spot.action, let act {
      content.accessibilityAction { act(action) }
    } else {
      content
    }
  }
}
