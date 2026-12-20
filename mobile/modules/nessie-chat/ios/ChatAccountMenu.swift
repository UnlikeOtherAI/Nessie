import SwiftUI
import WebKit
import ImageIO

struct ChatAccountMenu: View {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject var api: ChatAPI
  let action: ChatAction
  let close: () -> Void
  @State private var user: ChatValue = .null
  @State private var statuses: [ChatValue] = []
  @State private var availability = "auto"
  @State private var presence = ""
  @State private var savingPresence = false
  @State private var error: String?
  @State private var confirmLogout = false
  private func go(_ path: String) {
    action("navigate", path)
    close()
  }
  @MainActor private func read() async {
    do {
      async let me = api.get("/api/auth/me")
      async let presenceList = api.get("/api/v1/identity/presence")
      async let list = api.get("/api/v1/identity/statuses")
      let data = try await (me, presenceList, list)
      user = data.0["user"]
      statuses = data.2.items
      let entry = data.1["users"].items.first { $0["userId"].text == api.userID }
      let manual = entry?["manualState"].text ?? ""
      availability = manual.isEmpty ? "auto" : manual
      presence = entry?["state"].text ?? ""
    } catch { self.error = error.localizedDescription }
  }
  private func entry(_ title: String, _ symbol: String, _ path: String) -> some View {
    Button {
      go(path)
    } label: {
      HStack(spacing: 12) {
        Image(systemName: symbol).font(.body).foregroundStyle(palette.textMuted).frame(width: 25)
        Text(L(title)).foregroundStyle(palette.text)
        Spacer()
        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(
          palette.textMuted)
      }.contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
  var body: some View {
    NavigationStack {
      List {
        Section {
          let headerPhoto: String = {
            if palette.values["photoUserId"] == api.userID,
              let published = palette.values["userPhoto"], !published.isEmpty
            {
              return published
            }
            return ChatAvatarSpec.person(
              id: api.userID, uoaSub: user["uoaSub"].text,
              attachment: user["avatarAttachmentId"].text, remote: user["avatarUrl"].text) ?? ""
          }()
          HStack {
            ChatAvatar(
              name: user.label, photo: headerPhoto, size: 46,
              background: palette.controlSurface, foreground: palette.text, border: palette.surface,
              presence: palette.values["presence"])
            VStack(alignment: .leading) {
              Text(user.label).font(.headline)
              Text(user["email"].text).font(.caption).foregroundStyle(palette.textMuted)
            }
            Spacer()
            Button {
              go("/login?intent=add-account")
            } label: {
              Image(systemName: "person.badge.plus").frame(width: 44, height: 44)
            }.buttonStyle(.borderless).accessibilityLabel(L("Add account"))
          }
          ForEach(api.accounts, id: \.self) { account in
            let accountUser = account["user"]
            let accountPhoto = ChatAvatarSpec.person(
              id: accountUser.id, uoaSub: accountUser["uoaSub"].text,
              attachment: accountUser["avatarAttachmentId"].text,
              remote: accountUser["avatarUrl"].text) ?? ""
            Button {
              action("switch-account", accountUser.id)
            } label: {
              HStack(spacing: 10) {
                ChatAvatar(
                  name: accountUser.label, photo: accountPhoto, size: 28,
                  background: palette.controlSurface, foreground: palette.text)
                VStack(alignment: .leading, spacing: 1) {
                  Text(accountUser.label).foregroundStyle(palette.text)
                  if !accountUser["email"].text.isEmpty {
                    Text(accountUser["email"].text).font(.caption).foregroundStyle(palette.textMuted)
                  }
                }
              }
            }
          }
        }.listRowBackground(palette.surface)
        Section {
          VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
              Circle().fill(palette.presence(presence))
                .frame(width: 8, height: 8)
              Text(L("Availability"))
              Spacer()
              if !presence.isEmpty {
                Text(L(presence == "online" ? "Active" : presence.capitalized)).foregroundStyle(
                  palette.textMuted)
              }
            }
            Picker(
              L("Availability"),
              selection: Binding(
                get: { availability },
                set: { state in
                  guard !savingPresence else { return }
                  savingPresence = true
                  Task {
                    defer { savingPresence = false }
                    do {
                      try await api.get(
                        "/api/v1/identity/presence/me", "PUT",
                        ["state": state == "auto" ? NSNull() as Any : state as Any])
                      await read()
                    } catch { self.error = error.localizedDescription }
                  }
                })
            ) {
              ForEach(["auto", "active", "away"], id: \.self) { Text(L($0.capitalized)).tag($0) }
            }.pickerStyle(.segmented).disabled(savingPresence)
          }.padding(.vertical, 4)
          entry(
            statuses.isEmpty ? "Set up statuses" : "Edit statuses", "face.smiling",
            "/settings/status")
          ForEach(statuses, id: \.id) { status in
            Button {
              Task {
                do {
                  if status["activeNow"].yes {
                    try await api.get("/api/v1/identity/statuses/active", "DELETE")
                  } else {
                    try await api.get("/api/v1/identity/statuses/" + status.id + "/activate", "POST", [:])
                  }
                  await read()
                } catch { self.error = error.localizedDescription }
              }
            } label: {
              HStack {
                Text(status["emoji"].text + " " + status.label)
                Spacer()
                if status["activeNow"].yes { Image(systemName: "checkmark") }
              }
            }
          }
          LabeledContent(L("Language"), value: chatLanguageName())
          Button {
            action("present-account-web", "")
            close()
          } label: {
            Label(L("Open in web"), systemImage: "safari")
          }
        }.listRowBackground(palette.surface)
        Section {
          ForEach(ActionMenuSlot.allCases, id: \.self) { slot in
            switch slot {
            case .alerts:
              entry("Alerts", "bell", "/alerts")
            case .clients:
              entry("Clients", "bubble.left.and.bubble.right", "/comms")
            case .news:
              entry("News", "newspaper", "/news")
            case .settings:
              entry("Your settings", "gearshape", "/settings")
            case .feedback:
              entry("Send feedback", "questionmark.circle", "/feedback")
            case .debug:
              if user["superAdmin"].yes { entry("Debug", "ladybug", "/admin/advanced/debug") }
            case .update: EmptyView()
            case .dictation, .browser: EmptyView()
            }
          }
          Button(role: .destructive) {
            confirmLogout = true
          } label: {
            Label(L("Sign out"), systemImage: "rectangle.portrait.and.arrow.right")
              .foregroundStyle(palette.danger)
          }
        }.listRowBackground(palette.surface)
        if let error {
          Text(error).foregroundStyle(palette.danger).listRowBackground(palette.surface)
        }
      }
      .listStyle(.insetGrouped).environment(\.defaultMinListRowHeight, 46)
      .listRowSeparatorTint(palette.divider)
      .scrollContentBackground(.hidden)
      .background { palette.groupedSurface }
      .foregroundStyle(palette.text)
      .navigationTitle(L("Account")).navigationBarTitleDisplayMode(.inline)
      .toolbarBackground(palette.surface, for: .navigationBar)
      .toolbarBackground(.visible, for: .navigationBar)
      .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
      .toolbar { Button(L("Done"), action: close) }
      .task {
        action("accounts", "")
        await read()
      }
      .confirmationDialog(L("Sign out of this account?"), isPresented: $confirmLogout) {
        Button(L("Sign out"), role: .destructive) {
          action("logout", "")
          close()
        }
      }
    }
    .environment(\.colorScheme, palette.contentScheme)
    .environment(\.chatAPI, api)
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
    .presentationDragIndicator(.visible).presentationDetents([.large])
  }
}

final class ChatPalette: ObservableObject {
  @Published var values: [String: String]
  init(values: [String: String] = [:]) {
    self.values = values
  }
  func color(_ key: String, default fallback: Color) -> Color {
    Self.css(values[key], default: fallback)
  }
  static func css(_ input: String?, default fallback: Color) -> Color {
    guard let input else { return fallback }
    if input.hasPrefix("#") {
      let chars = input.dropFirst()
      let hex =
        chars.count == 3 || chars.count == 4
        ? chars.map { String(repeating: String($0), count: 2) }.joined() : String(chars)
      guard hex.count == 6 || hex.count == 8, let value = UInt64(hex, radix: 16) else {
        return fallback
      }
      let rgb = hex.count == 8 ? value >> 8 : value
      return Color(
        red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255,
        blue: Double(rgb & 255) / 255, opacity: hex.count == 8 ? Double(value & 255) / 255 : 1)
    }
    if input.hasPrefix("rgb") {
      let numbers = input.components(
        separatedBy: CharacterSet(charactersIn: "0123456789.").inverted
      ).compactMap(Double.init)
      if numbers.count >= 3 {
        return Color(
          red: numbers[0] / 255, green: numbers[1] / 255, blue: numbers[2] / 255,
          opacity: numbers.count > 3 ? numbers[3] : 1)
      }
    }
    return fallback
  }
  var focused: Bool { values["focus"] == "true" }
  var listScheme: ColorScheme { Self.readableInk(on: list) == .white ? .dark : .light }
  var clearance: CGFloat { CGFloat(Double(values["clearance"] ?? "") ?? 0) }
  var list: Color { color("list", default: surface) }
  var ink: Color { color("ink", default: text) }
  var muted: Color { color("muted", default: textMuted) }
  var rail: Color { color("rail", default: list) }
  var railInk: Color { color("railInk", default: ink) }
  var accent: Color { color("accent", default: text) }
  var onAccent: Color { color("onAccent", default: surface) }

  var surface: Color { color("surface", default: Color(uiColor: .systemBackground)) }
  var text: Color { color("text", default: .primary) }
  var textMuted: Color { color("textMuted", default: .secondary) }
  var divider: Color { color("divider", default: Color(uiColor: .separator)) }
  var controlSurface: Color {
    color("controlSurface", default: Color(uiColor: .secondarySystemBackground))
  }
  var groupedSurface: some View { surface.overlay(controlSurface) }
  var controlPressed: Color { color("controlPressed", default: text.opacity(0.12)) }
  var link: Color { color("link", default: text) }
  var danger: Color { color("danger", default: Color(uiColor: .systemRed)) }
  var warning: Color { color("warning", default: Color(uiColor: .systemOrange)) }
  var scrim: Color { color("scrim", default: .black.opacity(0.42)) }
  var selection: Color { color("selection", default: accent.opacity(0.15)) }
  var contentAccent: Color { color("contentAccent", default: accent) }
  var contentOnAccent: Color { color("contentOnAccent", default: onAccent) }
  var contentSelection: Color { color("contentSelection", default: contentAccent.opacity(0.15)) }
  var railScheme: ColorScheme { Self.readableInk(on: rail) == .white ? .dark : .light }
  var contentScheme: ColorScheme { Self.readableInk(on: surface) == .white ? .dark : .light }

  /// The colour of a presence mark. The web paints its dots with the theme's own fills (`--success`,
  /// `--warning`, `--danger`), not its text colours, and a list reads them from the navigation scope.
  /// `active` is the account's own word for online.
  func presence(_ state: String, onList: Bool = false) -> Color {
    func fill(_ list: String, _ content: String, _ fallback: Color) -> Color {
      color(onList ? list : content, default: color(content, default: fallback))
    }
    switch state {
    case "online", "active": return fill("navSuccess", "success", Color(uiColor: .systemGreen))
    case "away": return fill("navWarningFill", "warningFill", warning)
    // An agent whose computer does not answer, as the web marks a local model that is down.
    case "unavailable", "computer-offline": return fill("navDangerFill", "dangerFill", danger)
    default: return onList ? muted : textMuted
    }
  }

  static func readableInk(on background: Color, traits: UITraitCollection? = nil) -> Color {
    let fill = UIColor(background)
    let resolved = traits.map { fill.resolvedColor(with: $0) } ?? fill
    var red = CGFloat.zero
    var green = CGFloat.zero
    var blue = CGFloat.zero
    var alpha = CGFloat.zero
    guard resolved.getRed(&red, green: &green, blue: &blue, alpha: &alpha) else { return .primary }
    func linear(_ value: CGFloat) -> CGFloat {
      value <= 0.04045 ? value / 12.92 : pow((value + 0.055) / 1.055, 2.4)
    }
    let luminance = 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)
    return luminance > 0.179 ? .black : .white
  }
}

private struct ChatAPIEnvironmentKey: EnvironmentKey {
  static let defaultValue: ChatAPI? = nil
}

extension EnvironmentValues {
  var chatAPI: ChatAPI? {
    get { self[ChatAPIEnvironmentKey.self] }
    set { self[ChatAPIEnvironmentKey.self] = newValue }
  }
}

struct ChatAvatar: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.chatAPI) private var chatAPI
  @Environment(\.colorScheme) private var colorScheme
  let name: String
  let photo: String
  var glyph = ""
  var teamMark = false
  let size: CGFloat
  let background: Color
  var foreground: Color? = nil
  var border: Color? = nil
  var presence: String? = nil
  /// A circle instead of a rounded square: a picture that fills a round bar control.
  var round = false
  /// A picture the caller already fetched and decoded, drawn instead of loading `photo`.
  var image: UIImage? = nil
  @State private var picture: (source: String, bitmap: UIImage)?
  private var pictureKey: String { (chatAPI?.generation ?? "") + "|" + photo }
  private var corner: CGFloat { round ? size / 2 : size * 0.26 }
  private var initialsColor: Color {
    foreground
      ?? ChatPalette.readableInk(
        on: background,
        traits: UITraitCollection(userInterfaceStyle: colorScheme == .dark ? .dark : .light))
  }
  private var initials: String {
    name.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first).map {
      String($0).uppercased()
    }.joined()
  }
  private var fallback: some View {
      Group {
        if teamMark { Image(systemName: "person.3.fill") }
        else { Text(glyph.isEmpty ? initials : glyph) }
      }.font(.system(size: size * 0.42, weight: .bold)).foregroundStyle(initialsColor)
  }
  var body: some View {
    ZStack {
      RoundedRectangle(cornerRadius: corner).fill(background)
      if let image {
        Image(uiImage: image).renderingMode(.original).resizable().scaledToFill()
      } else if let image = picture, image.source == pictureKey {
        Image(uiImage: image.bitmap).renderingMode(.original).resizable().scaledToFill()
      } else { fallback }
    }.frame(width: size, height: size).clipShape(RoundedRectangle(cornerRadius: corner))
      .overlay(alignment: .bottomTrailing) {
        if let presence {
          Circle().fill(palette.presence(presence))
            .frame(width: size * 0.27, height: size * 0.27).overlay(
              Circle().stroke(border ?? Color(uiColor: .systemBackground), lineWidth: 1.5)
            )
            .offset(x: round ? -size * 0.03 : 1, y: round ? -size * 0.03 : 1)
        }
      }.accessibilityHidden(true)
      .task(id: pictureKey) {
        picture = nil
        guard image == nil, !photo.isEmpty else { return }
        if let spec = ChatAvatarSpec(decoding: photo) {
          if let api = chatAPI, !spec.paths.isEmpty,
            let bitmap = await ChatAvatarStore.shared.image(api, paths: spec.paths), !Task.isCancelled
          {
            picture = (pictureKey, bitmap)
            return
          }
          if !spec.remote.isEmpty, let bitmap = await ChatAvatarImages.image(spec.remote), !Task.isCancelled {
            picture = (pictureKey, bitmap)
          }
          return
        }
        if let bitmap = await ChatAvatarImages.image(photo), !Task.isCancelled {
          picture = (pictureKey, bitmap)
        }
      }
  }
}

/// UOA serves generated artwork as SVG. Decode it as an image in WebKit, with no page navigation
/// or script execution inside the SVG. Photos use UIKit. Both paths produce an ordinary toolbar image.
@MainActor
enum ChatAvatarImages {
  private static let cache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 96
    cache.totalCostLimit = 8 * 1024 * 1024
    return cache
  }()
  private static let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.timeoutIntervalForRequest = 15
    return URLSession(configuration: config)
  }()
  private static let vectorRenderer: WKWebView = {
    let config = WKWebViewConfiguration()
    config.websiteDataStore = .nonPersistent()
    return WKWebView(frame: .zero, configuration: config)
  }()

  static func image(_ source: String) async -> UIImage? {
    guard !source.isEmpty else { return nil }
    let limit = 5 * 1024 * 1024
    let data: Data
    let type: String
    if source.hasPrefix("data:image/"), let comma = source.firstIndex(of: ","),
      source.utf8.count <= 4 * ((limit + 2) / 3) + 80,
      source[..<comma].hasSuffix(";base64"),
      let decoded = Data(base64Encoded: String(source[source.index(after: comma)...])) {
      data = decoded
      type = String(source[source.index(source.startIndex, offsetBy: 5)..<comma].prefix(while: { $0 != ";" }))
    } else {
      guard let url = URL(string: source), url.user == nil, url.password == nil,
        url.scheme == "https" || (url.scheme == "http" && ["127.0.0.1", "localhost", "::1"].contains(url.host))
      else { return nil }
      // Only provider-versioned URLs are immutable. An upload can replace an unversioned URL.
      let versioned = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.contains {
        $0.name == "v" && $0.value?.isEmpty == false
      } == true
      if versioned, let image = cache.object(forKey: source as NSString) { return image }
      guard let (bytes, response) = try? await session.data(from: url),
        (response as? HTTPURLResponse)?.statusCode == 200, bytes.count <= limit, !Task.isCancelled
      else { return nil }
      data = bytes
      type = response.mimeType ?? ""
      guard let image = await decode(data, type) else { return nil }
      if versioned { cache.setObject(image, forKey: source as NSString, cost: 144 * 144 * 4) }
      return image
    }
    return await decode(data, type)
  }

  private static func decode(_ data: Data, _ type: String) async -> UIImage? {
    if type != "image/svg+xml" {
      guard let source = CGImageSourceCreateWithData(data as CFData, nil),
        let thumb = CGImageSourceCreateThumbnailAtIndex(source, 0, [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: 144,
        ] as CFDictionary) else { return nil }
      return UIImage(cgImage: thumb)
    }
    let draw = """
      const img = new Image();
      img.src = 'data:image/svg+xml;base64,' + encoded;
      await img.decode();
      const scale = 144 / Math.max(img.naturalWidth, img.naturalHeight);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
      """
    guard !Task.isCancelled, let png = try? await vectorRenderer.callAsyncJavaScript(draw,
      arguments: ["encoded": data.base64EncodedString()], in: nil, contentWorld: .defaultClient) as? String,
      let decoded = Data(base64Encoded: png) else { return nil }
    return UIImage(data: decoded)
  }
}
