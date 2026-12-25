import SwiftUI
import UIKit

/// How wide the reader's screen is taken to be.
public enum NessieEmailWidth: Sendable { case phone, wide }

/// An email as its reader sees it, always in its own light colours. With an `editor` its blocks are selected,
/// typed in, added beside and dragged; without one it is a picture of the email that a screen reader can read.
///
/// `pictures` are the ones fetched so far, by the names the page gives them; the rest wait as grey frames.
public struct NessieEmailCanvas: View {
  private let page: NessieEmailPage
  private let width: NessieEmailWidth
  private let pictures: [String: UIImage]
  private let editor: NessieEmailEditor?
  @State private var room: CGFloat = 0
  @State private var dragging: NessieEmailBlock?
  @State private var place: NessieEmailPlace?
  @State private var frames = EmailFrames.Value()

  public init(
    _ page: NessieEmailPage, width: NessieEmailWidth, pictures: [String: UIImage] = [:],
    editor: NessieEmailEditor? = nil
  ) {
    self.page = page
    self.width = width
    self.pictures = pictures
    self.editor = editor
  }

  public var body: some View {
    let email = EmailPage(page: page, width: width, scale: emailScale(available: room, width: page.reach(width)),
      pictures: pictures)
    VStack(spacing: 0) {
      Color.clear.frame(height: 0).background {
        GeometryReader { proxy in
          Color.clear.onChange(of: proxy.size.width, initial: true) { _, width in room = width }
        }
      }
      if room > 0 {
        if let editor {
          email
            .environment(\.emailEditing, editor)
            .environment(\.emailMarks, EmailMarks(dragging: dragging?.id, place: place) { dragging = $0 })
            .coordinateSpace(name: emailSpace)
            .onPreferenceChange(EmailFrames.self) { frames = $0 }
            .onDrop(of: [.text], delegate: EmailDrop(
              frames: frames, dragging: $dragging, place: $place, onMove: editor.onMove))
        } else {
          email
        }
      }
    }
    .frame(maxWidth: .infinity)
    .background(emailColor(page.background))
    .onTapGesture { editor?.onSelect(nil) }
  }
}

extension NessieEmailPage {
  /// The width the whole email takes, its margins included.
  func reach(_ width: NessieEmailWidth) -> CGFloat {
    CGFloat(width == .phone ? phoneWidth : self.width + marginX * 4)
  }
}

/// The email at one size: its card of blocks and the footer under it.
struct EmailPage: View {
  @Environment(\.emailEditing) private var editing
  let page: NessieEmailPage
  let width: NessieEmailWidth
  let scale: CGFloat
  let pictures: [String: UIImage]

  var body: some View {
    let drawing = EmailDrawing(page: page, phone: width == .phone, scale: scale, pictures: pictures)
    VStack(spacing: 0) {
      card(drawing)
      EmailStack(nodes: [.text(page.footer)])
        .padding(.horizontal, drawing.points(page.footerPaddingX))
        .padding(.top, drawing.points(page.marginY))
    }
    .frame(width: min(page.reach(width) - CGFloat(page.marginX) * 2, CGFloat(page.width)) * scale)
    .padding(.vertical, drawing.points(page.marginY))
    .environment(\.emailDrawing, drawing)
    // Nothing of the phone's own look reaches into an email: not its dark colours and not its direction. Its words
    // have the sizes they are sent at; only what the canvas adds round them follows the reader's text size.
    .environment(\.layoutDirection, .leftToRight)
    .nessieTheme(.light)
  }

  private func card(_ drawing: EmailDrawing) -> some View {
    let blocks = page.blocks.filter { editing != nil || !$0.nodes.isEmpty }
    let padding = drawing.phone ? page.cardPaddingPhone : page.cardPadding
    let spaces = emailRowSpaces(wide: blocks.map(\.isWide), padding: padding, gap: page.gap)
    return VStack(spacing: 0) {
      ForEach(Array(blocks.enumerated()), id: \.element.id) { index, block in
        EmailBlockView(
          block: block, place: NessieEmailPlace(slot: NessieEmailPlace.root, index: index), count: blocks.count)
          .padding(.horizontal, drawing.points(spaces[index].side))
          .padding(.top, drawing.points(spaces[index].top))
          .padding(.bottom, drawing.points(spaces[index].bottom))
          .zIndex(block.holds(editing?.selection) ? 1 : 0)
      }
      if let editing {
        VStack(spacing: NessieSpace.s8) {
          if blocks.isEmpty {
            Text(editing.labels.empty).nessieText(.label, .inkMuted).multilineTextAlignment(.center)
          }
          NessieButton(editing.labels.add, icon: .plus, variant: .plain) {
            editing.onAdd(NessieEmailPlace(slot: NessieEmailPlace.root, index: blocks.count))
          }
        }
        .padding(NessieSpace.s16)
      } else if blocks.isEmpty {
        Color.clear.frame(height: drawing.points(padding * 2))
      }
    }
    .frame(maxWidth: .infinity)
    .background(EmailSlotFrames(id: NessieEmailPlace.root, refuses: [], inside: []))
    .background { emailColor(page.cardColor).clipShape(corners(drawing)) }
    .modifier(EmailCorners(shape: corners(drawing), cut: editing == nil))
  }

  private func corners(_ drawing: EmailDrawing) -> RoundedRectangle {
    RoundedRectangle(cornerRadius: drawing.points(page.cardRadius))
  }
}

/// A band meets the card's edges, so the card cuts it to its corners; an editor leaves its handles whole instead.
private struct EmailCorners: ViewModifier {
  let shape: RoundedRectangle
  let cut: Bool

  func body(content: Content) -> some View {
    if cut { content.clipShape(shape) } else { content }
  }
}
