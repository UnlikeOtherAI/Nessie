import NessieUI
import SwiftUI

/// The window sizes a cloud browser may be given, the same five everywhere.
struct ChannelBrowserWindowSize {
  let id: String
  let name: String
  let width: Int
  let height: Int

  static var presets: [ChannelBrowserWindowSize] {
    [
      .init(id: "laptop", name: L("Laptop"), width: 1280, height: 800),
      .init(id: "desktop", name: L("Desktop"), width: 1440, height: 900),
      .init(id: "wide", name: L("Wide"), width: 1680, height: 1050),
      .init(id: "tablet", name: L("Tablet"), width: 768, height: 1024),
      .init(id: "phone", name: L("Phone"), width: 390, height: 844),
    ]
  }
}

/// Picks the browser's window size. A size that is none of the five is shown as it is.
struct ChannelBrowserWindowPicker: View {
  let current: CGSize
  let choose: (ChannelBrowserWindowSize) -> Void

  var body: some View {
    NessieFormField(L("Window size")) {
      NessieSelect(L("Window size"), selection: selection, options: options)
    }
  }

  private var matched: ChannelBrowserWindowSize? {
    ChannelBrowserWindowSize.presets.first {
      CGFloat($0.width) == current.width && CGFloat($0.height) == current.height
    }
  }

  private var options: [NessieOption<String>] {
    var list = ChannelBrowserWindowSize.presets.map {
      NessieOption($0.id, $0.name + " · " + String($0.width) + "×" + String($0.height))
    }
    if matched == nil && current != .zero {
      list.insert(NessieOption("", String(Int(current.width)) + "×" + String(Int(current.height))), at: 0)
    }
    return list
  }

  private var selection: Binding<String?> {
    Binding(
      get: { matched?.id ?? (current == .zero ? nil : "") },
      set: { id in
        if let preset = ChannelBrowserWindowSize.presets.first(where: { $0.id == id }) { choose(preset) }
      })
  }
}
