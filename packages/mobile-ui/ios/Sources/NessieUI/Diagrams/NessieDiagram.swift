import SwiftUI

/// A picture of boxes and arrows with no positions of its own: `NessieWorkflowCanvas(diagram:)` places everything.
public struct NessieDiagram: Equatable, Sendable {
  /// Which way the arrows run.
  public enum Direction: String, Sendable { case downward, upward, rightward, leftward }

  /// The outline of a node.
  public enum Shape: String, CaseIterable, Sendable {
    case rectangle, rounded, stadium, subroutine, cylinder, circle, doubleCircle, flag, diamond, hexagon
    case leanRight, leanLeft, trapezoid, trapezoidFlipped
  }

  public enum Line: String, Sendable { case solid, dotted, thick, hidden }
  public enum Tip: String, Sendable { case none, arrow, circle, cross }

  public struct Node: Equatable, Sendable, Identifiable {
    public let id: String
    public var title: String
    public var caption: String
    public var shape: Shape
    /// Readiness or kind; nil draws a plain box.
    public var tone: NessieTone?
    public var dashed: Bool
    /// Whether a tap on it leads somewhere.
    public var opens: Bool
    /// The group it stands in.
    public var group: String?

    public init(
      id: String, title: String, caption: String = "", shape: Shape = .rounded, tone: NessieTone? = nil,
      dashed: Bool = false, opens: Bool = false, group: String? = nil
    ) {
      self.id = id
      self.title = title
      self.caption = caption
      self.shape = shape
      self.tone = tone
      self.dashed = dashed
      self.opens = opens
      self.group = group
    }
  }

  /// An arrow. Either end may be a node or a group.
  public struct Link: Equatable, Sendable {
    public var source: String
    public var target: String
    public var label: String
    public var line: Line
    public var head: Tip
    public var tail: Tip

    public init(
      _ source: String, _ target: String, label: String = "", line: Line = .solid, head: Tip = .arrow, tail: Tip = .none
    ) {
      self.source = source
      self.target = target
      self.label = label
      self.line = line
      self.head = head
      self.tail = tail
    }
  }

  /// A titled frame around nodes and other groups.
  public struct Group: Equatable, Sendable, Identifiable {
    public let id: String
    public var title: String
    public var parent: String?
    public var direction: Direction?

    public init(id: String, title: String, parent: String? = nil, direction: Direction? = nil) {
      self.id = id
      self.title = title
      self.parent = parent
      self.direction = direction
    }
  }

  /// What the picture is, for a person who hears it.
  public var name: String
  public var direction: Direction
  public var nodes: [Node]
  public var links: [Link]
  public var groups: [Group]

  public init(
    _ name: String, direction: Direction = .downward, nodes: [Node], links: [Link], groups: [Group] = []
  ) {
    self.name = name
    self.direction = direction
    self.nodes = nodes
    self.links = links
    self.groups = groups
  }
}

/// How a diagram stands in a screen.
public enum NessieDiagramStyle: Sendable {
  /// As wide as the column and never larger than life. It does not take a finger, so the page under it scrolls.
  case fitted
  /// Fills the space it is given, moves with one finger and zooms with two.
  case explorable
}
