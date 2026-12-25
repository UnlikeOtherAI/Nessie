import CoreGraphics
import Foundation

/// One box of a page and where it ends up standing. It is laid out against its parent first and gets its place on
/// the page at the end, when everything around it is known. One thread lays a page out and hands it on whole.
final class DrawnPlace: @unchecked Sendable {
  let box: DrawnBox
  var children: [DrawnPlace]
  /// Against the border box of its parent, until `frame` is known.
  var origin = CGPoint.zero
  var size = CGSize.zero
  /// How far down the first line of words stands.
  var baseline: CGFloat?
  var frame = CGRect.zero
  /// The frame and everything in it that sticks out.
  var extent = CGRect.zero
  let vector: NessieVectorDocument?
  /// Its words set in lines, kept once they have been drawn.
  var lines: DrawnLines?

  /// What the last layout was for, so the same question is answered once.
  var settled: (width: CGFloat, height: CGFloat?)?
  var narrowest: CGFloat?
  var widest: CGFloat?
  var heights: [CGFloat: (height: CGFloat, baseline: CGFloat?)] = [:]

  /// The boxes that take part in the flow, and those that stand on their own.
  let flow: [DrawnPlace]
  let apart: [DrawnPlace]

  init(_ box: DrawnBox) {
    self.box = box
    let children = (box.children ?? []).map(DrawnPlace.init)
    self.children = children
    flow = children.filter { $0.box.place == nil }
    apart = children.filter { $0.box.place != nil }
    vector = box.drawing.flatMap { NessieVectorDocument(Data($0.svg.utf8)) }
  }

  var edges: DrawnInsets {
    guard let edges = box.edges, edges.count == 4 else { return DrawnInsets() }
    return DrawnInsets(edges.map { .fixed($0?.width ?? 0) }, of: 0)
  }

  /// Padding and edges together.
  func chrome(_ whole: CGFloat?) -> DrawnInsets {
    let edge = edges
    var sum = DrawnInsets(box.padding, of: whole)
    sum.top += edge.top
    sum.right += edge.right
    sum.bottom += edge.bottom
    sum.left += edge.left
    return sum
  }

  func margins(_ whole: CGFloat?) -> DrawnInsets { DrawnInsets(box.margin, of: whole) }

  /// Whether a side shares out what is left over: top, right, bottom, left.
  func springs(_ side: Int) -> Bool {
    guard let margin = box.margin, margin.count == 4 else { return false }
    return margin[side] == nil
  }

  /// A measure the box asks for, as the size of its border box.
  func across(_ length: DrawnLength?, _ whole: CGFloat?) -> CGFloat? {
    guard let value = length?.value(of: whole) else { return nil }
    return max(0, box.inner == true ? value + chrome(whole).across : value)
  }

  func down(_ length: DrawnLength?, _ whole: CGFloat?, padding: CGFloat?) -> CGFloat? {
    guard let value = length?.value(of: whole) else { return nil }
    return max(0, box.inner == true ? value + chrome(padding).down : value)
  }

  func clampedAcross(_ value: CGFloat, _ whole: CGFloat?) -> CGFloat {
    let most = across(box.maxWidth, whole).map { min(value, $0) } ?? value
    return max(most, across(box.minWidth, whole) ?? 0)
  }

  func clampedDown(_ value: CGFloat, _ whole: CGFloat?, padding: CGFloat?) -> CGFloat {
    let most = down(box.maxHeight, whole, padding: padding).map { min(value, $0) } ?? value
    return max(most, down(box.minHeight, whole, padding: padding) ?? 0)
  }

  var isLeaf: Bool { box.layout == nil }
}
