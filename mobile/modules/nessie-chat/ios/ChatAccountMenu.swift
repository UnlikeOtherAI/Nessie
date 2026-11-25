import SwiftUI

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
      async let presenceList = api.get("/api/presence")
      async let list = api.get("/api/statuses")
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
        Image(systemName: symbol).font(.body).foregroundStyle(.secondary).frame(width: 25)
        Text(L(title)).foregroundStyle(.primary)
        Spacer()
        Image(systemName: "chevron.right").font(.caption.weight(.semibold)).foregroundStyle(
          .tertiary)
      }.contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
  var body: some View {
    NavigationStack {
      List {
        Section {
          HStack {
            ChatAvatar(
              name: user.label, photo: palette.values["userPhoto"] ?? "", size: 46,
              background: palette.accent, presence: palette.values["presence"])
            VStack(alignment: .leading) {
              Text(user.label).font(.headline)
              Text(user["email"].text).font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            Button {
              go("/login?intent=add-account")
            } label: {
              Image(systemName: "person.badge.plus").frame(width: 44, height: 44)
            }.buttonStyle(.borderless).accessibilityLabel(L("Add account"))
          }
          ForEach(api.accounts, id: \.self) { account in
            Button(account["user"].label) { action("switch-account", account["user"].id) }
          }
        }
        Section {
          VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
              Circle().fill(presence == "online" ? .green : (presence == "away" ? .orange : .gray))
                .frame(width: 8, height: 8)
              Text(L("Availability"))
              Spacer()
              if !presence.isEmpty {
                Text(L(presence == "online" ? "Active" : presence.capitalized)).foregroundStyle(
                  .secondary)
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
                        "/api/presence/me", "PUT",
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
                    try await api.get("/api/statuses/active", "DELETE")
                  } else {
                    try await api.get("/api/statuses/" + status.id + "/activate", "POST", [:])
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
        }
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
            case .dictation: EmptyView()
            }
          }
          Button(role: .destructive) {
            confirmLogout = true
          } label: {
            Label(L("Sign out"), systemImage: "rectangle.portrait.and.arrow.right")
          }
        }
        if let error { Text(error).foregroundStyle(.red) }
      }
      .listStyle(.insetGrouped).environment(\.defaultMinListRowHeight, 46)
      .navigationTitle(L("Account")).navigationBarTitleDisplayMode(.inline)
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
    }.presentationDragIndicator(.visible).presentationDetents([.large])
  }
}

final class ChatPalette: ObservableObject {
  @Published var values: [String: String] = [:]
  private func color(_ key: String, default fallback: Color) -> Color {
    Self.css(values[key], default: fallback)
  }
  static func css(_ input: String?, default fallback: Color) -> Color {
    guard let input else { return fallback }
    if input.hasPrefix("#") {
      let chars = input.dropFirst()
      let hex =
        chars.count == 3
        ? chars.map { String(repeating: String($0), count: 2) }.joined() : String(chars)
      guard hex.count == 6, let rgb = Int(hex, radix: 16) else { return fallback }
      return Color(
        red: Double(rgb >> 16) / 255, green: Double((rgb >> 8) & 255) / 255,
        blue: Double(rgb & 255) / 255)
    }
    if input.hasPrefix("rgb") {
      let numbers = input.components(
        separatedBy: CharacterSet(charactersIn: "0123456789.").inverted
      ).compactMap(Double.init)
      if numbers.count >= 3 {
        return Color(red: numbers[0] / 255, green: numbers[1] / 255, blue: numbers[2] / 255,
          opacity: numbers.count > 3 ? numbers[3] : 1)
      }
    }
    return fallback
  }
  var clearance: CGFloat { CGFloat(Double(values["clearance"] ?? "") ?? 0) }
  var list: Color { color("list", default: Color(red: 0.13, green: 0.15, blue: 0.24)) }
  var ink: Color { color("ink", default: .white) }
  var muted: Color { color("muted", default: .gray) }
  var rail: Color { color("rail", default: Color(red: 0.04, green: 0.09, blue: 0.16)) }
  var railScheme: ColorScheme {
    var red: CGFloat = 0
    var green: CGFloat = 0
    var blue: CGFloat = 0
    var alpha: CGFloat = 0
    UIColor(rail).getRed(&red, green: &green, blue: &blue, alpha: &alpha)
    return red * 0.2126 + green * 0.7152 + blue * 0.0722 < 0.5 ? .dark : .light
  }
  var railInk: Color { color("railInk", default: .white) }
  var accent: Color { color("accent", default: .blue) }
  var onAccent: Color { color("onAccent", default: .white) }
}

struct ChatAvatar: View {
  let name: String
  let photo: String
  var glyph = ""
  let size: CGFloat
  let background: Color
  var presence: String?
  private var initials: String {
    name.split(whereSeparator: \.isWhitespace).prefix(2).compactMap(\.first).map {
      String($0).uppercased()
    }.joined()
  }
  var body: some View {
    ZStack {
      RoundedRectangle(cornerRadius: size * 0.26).fill(background)
      Text(glyph.isEmpty ? initials : glyph).font(.system(size: size * 0.42, weight: .bold))
        .foregroundStyle(.white)
      if let url = URL(string: photo), url.scheme == "https", url.user == nil, url.password == nil {
        AsyncImage(url: url) { image in
          image.resizable().scaledToFill()
        } placeholder: {
          Color.clear
        }
      } else if photo.hasPrefix("data:image/"), let comma = photo.firstIndex(of: ","),
        photo.count <= 1_500_000,
        let bytes = Data(base64Encoded: String(photo[photo.index(after: comma)...])),
        let ui = UIImage(data: bytes)
      {
        Image(uiImage: ui).resizable().scaledToFill()
      }
    }.frame(width: size, height: size).clipShape(RoundedRectangle(cornerRadius: size * 0.26))
      .overlay(alignment: .bottomTrailing) {
        if let presence {
          Circle().fill(presence == "online" ? .green : (presence == "away" ? .orange : .gray))
            .frame(width: size * 0.27, height: size * 0.27).overlay(
              Circle().stroke(.background, lineWidth: 1.5)
            )
            .offset(x: 1, y: 1)
        }
      }.accessibilityHidden(true)
  }
}
