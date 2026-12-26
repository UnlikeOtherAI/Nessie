import SwiftUI

/// How far a known amount of work has got. For work of unknown length use `NessieSpinner`.
public struct NessieProgressBar: View {
  @Environment(\.nessiePalette) private var palette
  private let value: Double
  private let label: String
  private let tone: NessieTone

  /// `value` runs from 0 to 1. `label` is spoken, not shown.
  public init(value: Double, label: String, tone: NessieTone = .accent) {
    self.value = value
    self.label = label
    self.tone = tone
  }

  public var body: some View {
    let fraction = min(max(value, 0), 1)
    Capsule().fill(palette.surfacePressed)
      .frame(height: NessieSpace.s6)
      .overlay(alignment: .leading) {
        GeometryReader { proxy in
          Capsule().fill(tone.fill(palette)).frame(width: proxy.size.width * fraction)
        }
      }
      .nessieAnimation(value: fraction)
      .accessibilityElement()
      .accessibilityLabel(label)
      .accessibilityValue(Text(fraction, format: .percent.precision(.fractionLength(0))))
  }
}

public enum NessieStepState: String, CaseIterable, Sendable {
  case done, current, pending, failed
}

/// One step of a `NessieStepList`.
public struct NessieStep: Identifiable {
  public let id: String
  public let title: String
  public let detail: String?
  public let state: NessieStepState

  public init(id: String? = nil, _ title: String, detail: String? = nil, state: NessieStepState) {
    self.id = id ?? title
    self.title = title
    self.detail = detail
    self.state = state
  }
}

/// The steps of a setup or a run, in order, each saying where it stands.
public struct NessieStepList: View {
  @Environment(\.nessiePalette) private var palette
  private let steps: [NessieStep]

  public init(_ steps: [NessieStep]) { self.steps = steps }

  @ViewBuilder private func marker(_ state: NessieStepState) -> some View {
    switch state {
    case .done: NessieIcon(.checkCircle, size: .lg, role: .success)
    case .current: NessieIcon(.radioOn, size: .lg, role: .accent)
    case .pending: NessieIcon(.radioOff, size: .lg, role: .inkSubtle)
    case .failed: NessieIcon(.error, size: .lg, role: .danger)
    }
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      ForEach(Array(steps.enumerated()), id: \.element.id) { index, step in
        HStack(alignment: .top, spacing: NessieSpace.s12) {
          VStack(spacing: NessieSpace.s2) {
            marker(step.state)
            if index < steps.count - 1 {
              Rectangle().fill(palette.divider).frame(width: NessieSpace.s2).frame(maxHeight: .infinity)
            }
          }
          VStack(alignment: .leading, spacing: NessieSpace.s2) {
            Text(step.title)
              .nessieText(step.state == .current ? .bodyStrong : .body, step.state == .pending ? .inkMuted : .ink)
            if let detail = step.detail, !detail.isEmpty {
              Text(detail).nessieText(.footnote, step.state == .failed ? .dangerText : .inkMuted)
            }
          }
          .padding(.bottom, NessieSpace.s16)
          .frame(maxWidth: .infinity, alignment: .leading)
        }
        .fixedSize(horizontal: false, vertical: true)
        .accessibilityElement(children: .combine)
      }
    }
  }
}

/// One event of an activity feed or a run: what happened, when, and optionally more under it.
public struct NessieTimelineItem<Content: View>: View {
  @Environment(\.nessiePalette) private var palette
  private let title: String
  private let meta: String?
  private let tone: NessieTone
  private let isLast: Bool
  private let content: Content

  /// `isLast` ends the rail. `meta` is a short time.
  public init(
    _ title: String, meta: String? = nil, tone: NessieTone = .neutral, isLast: Bool = false,
    @ViewBuilder content: () -> Content
  ) {
    self.title = title
    self.meta = meta
    self.tone = tone
    self.isLast = isLast
    self.content = content()
  }

  public var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s12) {
      VStack(spacing: NessieSpace.s4) {
        NessieDot(tone).padding(.top, NessieSpace.s6)
        if !isLast {
          Rectangle().fill(palette.divider).frame(width: NessieSize.borderWidth).frame(maxHeight: .infinity)
        }
      }
      .frame(width: NessieSize.iconMd)
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        HStack(alignment: .firstTextBaseline, spacing: NessieSpace.s8) {
          Text(title).nessieText(.label, .ink).multilineTextAlignment(.leading)
          Spacer(minLength: NessieSpace.s0)
          if let meta { Text(meta).nessieText(.caption, .inkSubtle) }
        }
        content
      }
      .padding(.bottom, NessieSpace.s16)
    }
    // The rail is as tall as this event, and never takes spare height from the screen around it.
    .fixedSize(horizontal: false, vertical: true)
  }
}

extension NessieTimelineItem where Content == EmptyView {
  public init(_ title: String, meta: String? = nil, tone: NessieTone = .neutral, isLast: Bool = false) {
    self.init(title, meta: meta, tone: tone, isLast: isLast) { EmptyView() }
  }
}

/// Text exactly as it was written: a log line, a command, an identifier. Selectable.
public struct NessieCodeBlock: View {
  @Environment(\.nessiePalette) private var palette
  private let text: String
  private let wraps: Bool

  /// With `wraps` off, long lines scroll sideways and keep their shape.
  public init(_ text: String, wraps: Bool = true) {
    self.text = text
    self.wraps = wraps
  }

  private var code: some View {
    Text(text).nessieText(.mono, .ink).textSelection(.enabled).padding(NessieSpace.s12)
  }

  public var body: some View {
    Group {
      if wraps {
        code.frame(maxWidth: .infinity, alignment: .leading)
      } else {
        ScrollView(.horizontal, showsIndicators: false) { code.fixedSize(horizontal: true, vertical: false) }
      }
    }
    .background(palette.surfaceSunken, in: RoundedRectangle.nessie(NessieRadius.md))
  }
}

/// A file: attached to a message, to a ticket, or about to be sent.
public struct NessieAttachmentPill: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let name: String
  private let detail: String?
  private let icon: NessieIconName
  private let progress: Double?
  private let action: (() -> Void)?
  private let onRemove: (() -> Void)?

  /// `detail` is the size or kind. `progress` (0–1) shows an upload under way.
  public init(
    name: String, detail: String? = nil, icon: NessieIconName = .file, progress: Double? = nil,
    action: (() -> Void)? = nil, onRemove: (() -> Void)? = nil
  ) {
    self.name = name
    self.detail = detail
    self.icon = icon
    self.progress = progress
    self.action = action
    self.onRemove = onRemove
  }

  private var label: some View {
    HStack(spacing: NessieSpace.s8) {
      NessieIcon(icon, role: .inkSubtle)
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        Text(name).nessieText(.labelStrong, .ink).lineLimit(1).truncationMode(.middle)
        if let progress {
          NessieProgressBar(value: progress, label: name)
        } else if let detail, !detail.isEmpty {
          Text(detail).nessieText(.caption, .inkSubtle).lineLimit(1)
        }
      }
    }
    .contentShape(Rectangle())
  }

  public var body: some View {
    HStack(spacing: NessieSpace.s8) {
      if let action {
        Button(action: action) { label }.buttonStyle(.nessieFade)
      } else {
        label
      }
      if let onRemove {
        Button(action: onRemove) { NessieIcon(.close, size: .sm, role: .inkMuted) }
          .buttonStyle(.nessieFade)
          .accessibilityLabel(strings.remove)
      }
    }
    .padding(.horizontal, NessieSpace.s12)
    .padding(.vertical, NessieSpace.s6)
    .frame(minHeight: NessieSize.touchTarget)
    .background(palette.surfaceRaised, in: RoundedRectangle.nessie(NessieRadius.md))
    .overlay {
      RoundedRectangle.nessie(NessieRadius.md).strokeBorder(palette.border, lineWidth: NessieSize.borderWidth)
    }
  }
}
