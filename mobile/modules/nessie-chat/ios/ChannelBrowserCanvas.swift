import NessieUI
import SwiftUI
import UIKit

/// The remote browser's moving picture and the one way a gesture reaches it: Nessie streams frames over its own
/// socket and forwards a controller's closed set of gestures. While the socket is down a screenshot stands in,
/// as a picture only, and a gesture that could not be confirmed is never replayed.
@MainActor final class ChannelBrowserCanvas: ObservableObject {
  struct Tab: Identifiable, Equatable {
    let id: String
    let title: String
    let url: String
  }

  @Published private(set) var picture: UIImage?
  @Published private(set) var pageURL = ""
  @Published private(set) var tabs: [Tab] = []
  @Published private(set) var viewport: CGSize = .zero
  @Published private(set) var connected = false
  @Published private(set) var inputStopped = false
  @Published private(set) var pictureFailed = false
  /// A new value opens a fresh socket.
  @Published private(set) var attempt = 0
  private var socket: URLSessionWebSocketTask?

  /// Holds the socket open while the view shows a live session; it ends with the view's task. A watching socket
  /// is the miniature's: the server refuses every gesture on it and never renews a claim from it.
  func run(api: ChatAPI, session: String, watch: Bool = false, closed: @escaping () async -> Void) async {
    let base = "/api/v1/executors/browser-sessions/" + session
    while !Task.isCancelled && api.isActive {
      var code = 0
      do {
        let task = try api.socket(base + "/canvas" + (watch ? "?watch=1" : ""))
        task.maximumMessageSize = 8_000_000
        socket = task
        task.resume()
        defer { task.cancel(with: .goingAway, reason: nil) }
        do {
          while !Task.isCancelled {
            let message = try await withTaskCancellationHandler {
              try await task.receive()
            } onCancel: {
              task.cancel(with: .goingAway, reason: nil)
            }
            apply(message)
          }
        } catch {
          code = task.closeCode.rawValue
        }
      } catch {
        code = 0
      }
      socket = nil
      connected = false
      tabs = []
      if Task.isCancelled {
        picture = nil
        return
      }
      // Anything but a clean close may have lost a gesture: the person resumes on a fresh connection.
      if code != 1000 { inputStopped = true }
      await preview(api: api, base: base)
      await closed()
      // Refused: access or the control lease changed, and only the person's own retry asks again.
      if code == 4003 { return }
      do { try await Task.sleep(for: .seconds(2)) } catch { return }
    }
  }

  private func preview(api: ChatAPI, base: String) async {
    do {
      let shot = try await api.get(base + "/screenshot")
      picture = Self.image(shot["imageDataUrl"].text)
      pictureFailed = false
    } catch {
      if !Task.isCancelled { pictureFailed = true }
    }
  }

  private static func image(_ dataURL: String) -> UIImage? {
    guard let comma = dataURL.firstIndex(of: ","),
      let data = Data(base64Encoded: String(dataURL[dataURL.index(after: comma)...]))
    else { return nil }
    return ChatAvatarImages.downsample(data, maxPixelSize: 1_280)
  }

  private func apply(_ message: URLSessionWebSocketTask.Message) {
    let data: Data
    switch message {
    case .string(let text): data = Data(text.utf8)
    case .data(let bytes): data = bytes
    @unknown default: return
    }
    // A frame that does not decode is skipped; the next one replaces it.
    guard let frame = try? JSONDecoder().decode(ChatValue.self, from: data), frame["type"].text == "frame",
      let next = Self.image(frame["imageDataUrl"].text)
    else { return }
    picture = next
    pictureFailed = false
    pageURL = frame["pageUrl"].text
    let size = frame["viewport"]
    if size["width"].count > 0, size["height"].count > 0 {
      viewport = CGSize(width: size["width"].count, height: size["height"].count)
    }
    tabs = frame["tabs"].items.map { Tab(id: $0.id, title: $0["title"].text, url: $0["url"].text) }
    connected = true
  }

  func send(_ input: [String: Any]) {
    guard connected, let socket else {
      inputStopped = true
      return
    }
    do {
      let data = try JSONSerialization.data(withJSONObject: ["type": "input", "input": input])
      socket.send(.string(String(decoding: data, as: UTF8.self))) { [weak self] error in
        guard error != nil else { return }
        Task { @MainActor in self?.inputStopped = true }
      }
    } catch {
      inputStopped = true
    }
  }

  func reconnect() {
    inputStopped = false
    attempt += 1
  }
}

/// The page as a surface a controller can use: a tap clicks where it lands and a drag scrolls. Everyone else gets
/// the same picture with no gestures on it at all.
struct ChannelBrowserSurface: View {
  @Environment(\.nessiePalette) private var palette
  @ObservedObject var canvas: ChannelBrowserCanvas
  let canDrive: Bool
  @State private var last: CGPoint?
  @State private var scrolled = false

  var body: some View {
    Group {
      if let picture = canvas.picture {
        Image(uiImage: picture).resizable().aspectRatio(contentMode: .fit)
          .overlay {
            if canDrive {
              GeometryReader { area in
                Color.clear.contentShape(Rectangle()).gesture(drag(in: area.size, picture: picture))
              }
            }
          }
          .accessibilityLabel(L("Current remote browser screen"))
      } else if canvas.pictureFailed {
        Text(L("The remote preview could not be refreshed. Try again in a moment."))
          .nessieText(.label, .inkMuted)
      } else {
        NessieSpinner(L("Preparing the remote preview…"))
      }
    }.frame(maxWidth: .infinity, maxHeight: .infinity)
  }

  private func drag(in size: CGSize, picture: UIImage) -> some Gesture {
    let remote = canvas.viewport == .zero ? picture.size : canvas.viewport
    let scale = size.width > 0 ? remote.width / size.width : 0
    func point(_ location: CGPoint) -> CGPoint {
      CGPoint(x: min(max(0, location.x * scale), remote.width), y: min(max(0, location.y * scale), remote.height))
    }
    return DragGesture(minimumDistance: 0)
      .onChanged { value in
        let now = point(value.location)
        let from = last ?? point(value.startLocation)
        let moved = hypot(value.translation.width, value.translation.height) >= 8
        guard scrolled || moved else { return }
        // A scroll is sent in steps: one for every few points the finger travels.
        guard hypot(now.x - from.x, now.y - from.y) >= 24 else { return }
        scrolled = true
        last = now
        canvas.send([
          "type": "scroll", "x": now.x, "y": now.y, "deltaX": from.x - now.x, "deltaY": from.y - now.y,
        ])
      }
      .onEnded { value in
        if !scrolled {
          let at = point(value.location)
          canvas.send(["type": "click", "x": at.x, "y": at.y])
        }
        last = nil
        scrolled = false
      }
  }
}
