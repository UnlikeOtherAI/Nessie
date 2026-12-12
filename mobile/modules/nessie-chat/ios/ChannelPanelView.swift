import SwiftUI

struct ChannelPanelSnapshot: Decodable {
  let revision: Int
  let model: ChannelPanel
}
final class ChannelPanelState: ObservableObject {
  @Published var snapshot: ChannelPanelSnapshot?
}

struct ChannelPanelView: View {
  @ObservedObject var state: ChannelPanelState
  @EnvironmentObject private var palette: ChatPalette
  let command: (Int, String) -> Void

  var body: some View {
    if let snapshot = state.snapshot {
      let model = snapshot.model
      let ink = ChatPalette.css(model.ink, default: .primary)
      let secondaryInk = ChatPalette.css(model.secondaryInk, default: .secondary)
      let accent = ChatPalette.css(model.accent, default: palette.accent)
      Group {
        switch model.layout {
        case .picker:
          Menu {
            ForEach(model.controls, id: \.id) { item in
              Button {
                command(snapshot.revision, item.id)
              } label: {
                if item.selected == true {
                  Label(item.label, systemImage: "checkmark")
                } else {
                  Text(item.label)
                }
              }.disabled(item.disabled == true)
            }
          } label: {
            HStack {
              CatalogueTitle(
                value: model.controls.first(where: { $0.selected == true })?.label ?? model.label,
                emphasis: true)
              Image(systemName: "chevron.up.chevron.down").font(.caption)
            }.frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle())
          }.background(ink.opacity(0.06), in: Capsule()).accessibilityLabel(model.label)
        case .tile:
          if let item = model.controls.first {
            Button {
              command(snapshot.revision, item.id)
            } label: {
              VStack(spacing: 4) {
                if let icon = item.artwork, icon.hasPrefix("data:image/png;base64,"),
                  let data = Data(base64Encoded: String(icon.dropFirst(22))),
                  let image = UIImage(data: data)
                {
                  Image(uiImage: image).resizable().scaledToFit().frame(
                    maxWidth: .infinity, maxHeight: .infinity)
                } else {
                  Image(systemName: item.symbol == "image" ? "photo" : "doc").font(.title)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                Text(item.label).font(.caption).lineLimit(2)
              }.padding(4).contentShape(Rectangle())
            }.buttonStyle(.plain).accessibilityLabel(item.detail ?? item.label)
          }
        case .action:
          if let item = model.controls.first {
            Button {
              command(snapshot.revision, item.id)
            } label: {
              Group {
                switch item.role {
                case .add: Image(systemName: "plus")
                case .remove: Image(systemName: "minus.circle")
                case .clone: Image(systemName: "doc.on.doc")
                case .inspect: Image(systemName: "info.circle")
                case .send: Image(systemName: "paperplane.fill")
                case .retry: Image(systemName: "arrow.clockwise")
                default: Text(item.label).font(.subheadline)
                }
              }.frame(maxWidth: .infinity, maxHeight: .infinity).contentShape(Rectangle())
            }.disabled(item.disabled == true).accessibilityLabel(item.label)
          }
        case .metric:
          if let item = model.controls.first {
            VStack(alignment: .leading, spacing: 4) {
              Text(item.label).font(.title2.bold()).monospacedDigit()
              if let detail = item.detail, !detail.isEmpty { CataloguePreview(value: detail) }
              if let points = item.trend, points.count > 1, let min = points.min(),
                let max = points.max()
              {
                Canvas { context, size in
                  var line = Path()
                  for (index, value) in points.enumerated() {
                    let point = CGPoint(
                      x: size.width * Double(index) / Double(points.count - 1),
                      y: size.height * (max == min ? 0.5 : 1 - (value - min) / (max - min)))
                    if index == 0 { line.move(to: point) } else { line.addLine(to: point) }
                  }
                  context.stroke(line, with: .color(accent), lineWidth: 2)
                }.frame(maxHeight: 36).accessibilityLabel(item.trendLabel ?? "")
              }
            }.frame(maxWidth: .infinity, alignment: .leading)
          }
        case .rows:
          ScrollView {
            VStack(alignment: .leading, spacing: 4) {
              ForEach(model.controls, id: \.id) { item in
                if item.role == .status || item.role == .metric {
                  contents(item, secondaryInk: secondaryInk)
                } else if item.role == .toggle {
                  Toggle(
                    isOn: Binding(
                      get: { item.selected == true },
                      set: { _ in command(snapshot.revision, item.id) })
                  ) {
                    contents(item, secondaryInk: secondaryInk)
                  }.disabled(item.disabled == true).accessibilityLabel(item.label)
                } else {
                  Button {
                    command(snapshot.revision, item.id)
                  } label: {
                    HStack {
                      contents(item, secondaryInk: secondaryInk)
                      Spacer()
                      Image(systemName: item.role == .remove ? "minus.circle" : "chevron.right")
                        .accessibilityHidden(true)
                    }.contentShape(Rectangle())
                  }.disabled(item.disabled == true)
                }
              }
            }.padding(.horizontal, 8)
          }.scrollBounceBehavior(.basedOnSize)
        }
      }.foregroundStyle(ink).tint(accent)
        .background(
          ChatPalette.css(model.fill, default: .clear), in: RoundedRectangle(cornerRadius: 8)
        )
        .accessibilityIdentifier("nessie.interface.channels." + model.id)
        .task(id: snapshot.revision) { command(snapshot.revision, "presented") }
    }
  }

  private func contents(_ item: ChannelControl, secondaryInk: Color) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      CatalogueTitle(value: item.label).font(.subheadline)
      if let detail = item.detail {
        Text(detail).font(.caption).foregroundStyle(secondaryInk).fixedSize(
          horizontal: false, vertical: true)
      }
    }
  }
}
