import NessieUI
import SwiftUI

private let adminPersonColourKey = "person.colour"
private let adminFormOfAddressKey = "person.formOfAddress"
private let adminTimeZoneKey = "clock.timeZone"
private let adminPersonColours = ["orange", "blue", "green", "violet", "pink", "sun"]
private let adminFormOfAddressLimit = 60

func adminScopedSettingsPath(_ keys: [String], teamID: String? = nil) -> String {
  var path = "/api/v1/workflows/settings/scoped?keys=" + keys.map(adminQuery).joined(separator: ",") + "&scope=user"
  if let teamID, !teamID.isEmpty { path += "&teamId=" + adminQuery(teamID) }
  return path
}

func adminSetting(_ data: ChatValue, _ key: String) -> ChatValue {
  data["settings"].items.first { $0["key"].text == key } ?? .null
}

/// The person's colour, how agents address them, and the clock they keep.
struct AdminProfilePersonSettings: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()
  @State var address = ""
  @State var loadedAddress = false
  @State var saved = false
  @State var choosingZone = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(key: "person-\(runner.version)", load: read) { data in
        colour(adminSetting(data["person"], adminPersonColourKey)["value"].text)
        formOfAddress(adminSetting(data["person"], adminFormOfAddressKey)["value"].text)
        zone(adminSetting(data["zone"], adminTimeZoneKey))
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  private func read() async throws -> ChatValue {
    let person = try await session.get(adminScopedSettingsPath([adminPersonColourKey, adminFormOfAddressKey]))
    let zone = try await session.get(adminScopedSettingsPath([adminTimeZoneKey], teamID: session.viewer.teamID))
    return .object(["person": person, "zone": zone])
  }

  private func write(_ key: String, _ value: Any, failure: String) {
    runner.run(key, failure: failure) {
      try await session.put(
        "/api/v1/workflows/settings/scoped/" + adminSegment(key),
        ["scope": "user", "locked": false, "value": value])
    }
  }

  private func colour(_ current: String) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      AdminPersonalHint(text: adminText("settings.personSettings.colourHint"))
      NessieFormField(adminText("settings.personSettings.colour")) {
        NessieSelect(
          adminText("settings.personSettings.colour"),
          selection: Binding<String?>(get: { current.isEmpty ? nil : current }, set: { chosen in
            if let chosen, chosen != current {
              write(adminPersonColourKey, chosen, failure: adminText("settings.personSettings.colourFailed"))
            }
          }),
          options: adminPersonColours.map { NessieOption($0, colourName($0)) })
      }
      .nessiePageMargin()
    }
  }

  private func colourName(_ id: String) -> String {
    adminText("settings.personSettings.colours." + id)
  }

  private func formOfAddress(_ stored: String) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(
        adminText("settings.personSettings.formOfAddressLabel"),
        help: adminText("settings.personSettings.formOfAddressHint")
      ) {
        NessieTextField(
          adminText("settings.personSettings.formOfAddressPlaceholder"),
          text: Binding(
            get: { loadedAddress ? address : stored },
            set: {
              address = String($0.prefix(adminFormOfAddressLimit))
              loadedAddress = true
              saved = false
            }))
      }
      .nessiePageMargin()
      NessieButtonRow {
        NessieButton(
          adminText("settings.personSettings.save"), variant: .primary, isLoading: runner.busy == adminFormOfAddressKey
        ) { saveAddress(stored) }
      }
      .nessiePageMargin()
      if saved { AdminPersonalHint(text: adminText("settings.personSettings.saved")) }
    }
  }

  private func saveAddress(_ stored: String) {
    let next = (loadedAddress ? address : stored).trimmingCharacters(in: .whitespacesAndNewlines)
    guard next != stored else { return }
    saved = false
    runner.run(adminFormOfAddressKey, failure: adminText("settings.personSettings.formOfAddressFailed")) {
      try await session.put(
        "/api/v1/workflows/settings/scoped/" + adminSegment(adminFormOfAddressKey),
        ["scope": "user", "locked": false, "value": adminPersonalValue(next.isEmpty ? nil : next)])
      saved = true
    }
  }

  private func zone(_ setting: ChatValue) -> some View {
    let value = setting["value"]
    let current = value["timeZone"].text.isEmpty ? "UTC" : value["timeZone"].text
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSection {
        NessieListRow(
          adminText("settings.personSettings.timeZoneLabel"),
          subtitle: zoneSummary(current, follows: value["followsDevice"].yes), accessory: .chevron
        ) { choosingZone = true }
      }
      AdminPersonalHint(text: zoneHint(setting, current: current))
    }
    .nessieSelectSheet(
      adminText("settings.personSettings.timeZoneLabel"), isPresented: $choosingZone,
      options: zoneOptions, selection: zoneSelection(current, follows: value["followsDevice"].yes),
      emptyTitle: adminText("settings.personSettings.timeZoneLabel"))
  }

  private var deviceZone: String { TimeZone.current.identifier }

  private func zoneName(_ identifier: String) -> String {
    identifier.replacingOccurrences(of: "_", with: " ")
  }

  private var automaticLabel: String {
    adminText("settings.personSettings.timeZoneAutomatic", ["zone": zoneName(deviceZone)])
  }

  private func zoneSummary(_ current: String, follows: Bool) -> String {
    follows ? automaticLabel : zoneName(current)
  }

  private func zoneHint(_ setting: ChatValue, current: String) -> String {
    var lines = [adminText("settings.personSettings.timeZoneHint")]
    if setting["value"]["followsDevice"].yes {
      lines.append(adminText("settings.personSettings.timeZoneFollows"))
    } else if setting["setAtScope"].text == "user" && deviceZone != current {
      lines.append(adminText("settings.personSettings.timeZoneDeviceElsewhere", ["zone": zoneName(deviceZone)]))
    }
    return lines.joined(separator: " ")
  }

  private var zoneOptions: [NessieOption<String>] {
    var options = [NessieOption("device", automaticLabel)]
    options += TimeZone.knownTimeZoneIdentifiers.map { NessieOption($0, zoneName($0)) }
    return options
  }

  private func zoneSelection(_ current: String, follows: Bool) -> Binding<String?> {
    Binding(get: { follows ? "device" : current }, set: { chosen in
      guard let chosen else { return }
      let followsDevice = chosen == "device"
      let value: [String: Any] = followsDevice
        ? ["timeZone": deviceZone, "followsDevice": true] : ["timeZone": chosen]
      write(adminTimeZoneKey, value, failure: adminText("settings.personSettings.timeZoneFailed"))
    })
  }
}
