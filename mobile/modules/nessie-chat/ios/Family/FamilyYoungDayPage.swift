import AVFoundation
import NessieFamilyUI
import NessieUI
import SwiftUI

/// Reads a sentence aloud in the reader's language with the device's own voice, for somebody who
/// cannot read yet. A new sentence stops the one before it, and leaving the screen stops it too.
final class FamilyVoice: ObservableObject {
  private let synthesizer = AVSpeechSynthesizer()

  func say(_ text: String) {
    synthesizer.stopSpeaking(at: .immediate)
    let utterance = AVSpeechUtterance(string: text)
    utterance.voice = AVSpeechSynthesisVoice(language: chatLocale().identifier(.bcp47))
    synthesizer.speak(utterance)
  }

  func stop() { synthesizer.stopSpeaking(at: .immediate) }
}

/// One thing in a young child's day: a sun or a moon for the part of the day, what it is, when
/// in words, where, and the faces of who is involved. Pressing it reads it aloud.
private struct FamilyYoungCard: View {
  @Environment(\.famPalette) private var palette
  let moment: FamilyYoungMoment
  /// Tomorrow's cards say neither "Now" nor "Next".
  let tomorrow: Bool
  let faces: [String: FamilyFace]
  let say: (String) -> Void

  private var entry: FamilyWeekEntry { moment.entry }
  private var people: [FamilyFace] { entry.named.compactMap { faces[$0] } }

  private var title: String {
    if entry.isBusy { return familyText("calendar.busy") }
    let title = entry.title ?? ""
    return title.isEmpty ? familyText("calendar.untitled") : title
  }

  private var label: String? {
    guard !tomorrow else { return nil }
    switch moment.when {
    case .now: return familyText("calendar.young.now")
    case .next: return familyText("calendar.young.next")
    case .allDay, .later: return nil
    }
  }

  private var words: String {
    guard !entry.allDay else { return familyText("calendar.allDay") }
    return familyText("calendar.young.time", [
      "part": FamilyDayPart(entry.start).words, "time": FamilyDay.time(entry.start)
    ])
  }

  /// Who else is in it, as a sentence: the whole family, or the others by name.
  private var company: String? {
    if entry.named.isEmpty { return familyText("calendar.young.withFamily") }
    let others = people.filter { !$0.isSelf }.map(\.said)
    return others.isEmpty ? nil : familyText("calendar.young.with", ["names": familyList(others)])
  }

  private var spoken: String {
    [label, title, words, entry.location, company].compactMap { $0 }.filter { !$0.isEmpty }
      .joined(separator: ". ")
  }

  var body: some View {
    let daylight = entry.allDay || FamilyDayPart(entry.start).isDaylight
    let now = !tomorrow && moment.when == .now
    let company = people.isEmpty ? [FamPerson.wholeFamily] : people.map(\.person)
    Button { say(spoken) } label: {
      HStack(spacing: FamSpace.pad) {
        FamilyDaySky(isDay: daylight, colour: people.count == 1 ? people[0].colour : .family)
        VStack(alignment: .leading, spacing: 1) {
          if let label { Text(label).famText(.strong, \.link) }
          Text(title).famText(.lead, \.ink)
          Text(words).famText(.note, \.inkMuted)
          if !entry.location.isEmpty { Text(entry.location).famText(.note, \.inkMuted) }
        }
        .multilineTextAlignment(.leading)
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        FamPeople(company)
      }
      .padding(.vertical, now ? FamSpace.pad : FamSpace.inner)
      .padding(.horizontal, now ? FamSpace.pad : 0)
      .background(
        now ? palette.surface : .clear, in: RoundedRectangle(cornerRadius: FamRadius.field, style: .continuous))
      .contentShape(Rectangle())
    }
    .buttonStyle(FamPressStyle(radius: FamRadius.field))
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(.isButton)
    .accessibilityLabel(spoken)
    .accessibilityIdentifier("family.young.card")
  }
}

/// The part of the day as a sun or a moon, on the wash of whose it is.
private struct FamilyDaySky: View {
  @Environment(\.famPalette) private var palette
  let isDay: Bool
  let colour: FamPersonColour

  var body: some View {
    let ink = colour.ink(palette)
    NessieIcon(isDay ? .sun : .moon, size: .xl).foregroundStyle(ink)
      .frame(width: 60, height: 60)
      .background(
        ink.opacity(palette.tint + 0.04), in: RoundedRectangle(cornerRadius: FamRadius.field, style: .continuous))
  }
}

/// A young child's calendar is one screen (docs/plans/2026-12-22-family-redesign/calendar.md →
/// Children): what is on now, what is next, and tomorrow behind a press. Large cards with the
/// faces of who is involved, a sun or a moon for the part of the day, and a press that reads the
/// card aloud. Nothing is added here: "Ask a grown-up" opens the family chat. The people who can
/// see the day are shown by their faces, and read aloud too.
struct FamilyYoungDayPage: View {
  let api: ChatAPI
  let viewer: FamilyViewer
  let navigate: (String) -> Void

  private struct Loaded {
    let today: FamilyWeekDay
    let tomorrow: FamilyWeekDay
    let faces: [String: FamilyFace]
    /// Everybody else in the family: they can see this day.
    let others: [FamilyFace]
    /// The family chat, where "Ask a grown-up" goes.
    let chat: String
    /// The moment the day was read: what is over by then is left out.
    let now: Date
  }

  @Environment(\.scenePhase) private var scenePhase
  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var showsTomorrow = false
  @StateObject private var voice = FamilyVoice()

  var body: some View {
    FamilyScreen(familyText("calendar.myDay"), spacing: FamSpace.page, onRefresh: { await load() }, content: {
      FamilyLoad(phase: phase, retry: { revision += 1 }, content: { day($0) }).nessiePageMargin()
    })
    .task(id: revision) { await load() }
    .task(id: scenePhase) { await keepFresh() }
    .onChange(of: scenePhase) { _, phase in
      if phase == .active { revision += 1 } else { voice.stop() }
    }
    .onDisappear { voice.stop() }
  }

  @ViewBuilder private func day(_ loaded: Loaded) -> some View {
    let moments = FamilyWeek.youngMoments(loaded.today.entries, now: loaded.now)
    if moments.isEmpty {
      // An evening with the day behind it is not a day with nothing on.
      let hadSomething = loaded.today.entries.contains { $0.kind != .item }
      FamEmpty(
        familyText(hadSomething ? "calendar.young.allDone" : "calendar.young.nothingToday"),
        icon: hadSomething ? .checkCircle : .sun)
    } else {
      VStack(spacing: 6) {
        ForEach(moments) { moment in
          FamilyYoungCard(moment: moment, tomorrow: false, faces: loaded.faces, say: voice.say)
        }
      }
    }
    FamButton(
      familyText("calendar.tomorrow"), icon: showsTomorrow ? .chevronUp : .chevronDown, tone: .quiet
    ) { showsTomorrow.toggle() }
    .accessibilityAddTraits(showsTomorrow ? .isSelected : [])
    .accessibilityIdentifier("family.young.tomorrow")
    if showsTomorrow { tomorrow(loaded) }
    FamButton(familyText("calendar.young.ask")) { navigate(loaded.chat) }
      .accessibilityIdentifier("family.young.ask")
    if !loaded.others.isEmpty { seenBy(loaded.others) }
  }

  @ViewBuilder private func tomorrow(_ loaded: Loaded) -> some View {
    let later = loaded.tomorrow.entries.filter { $0.kind != .item }
      .map { FamilyYoungMoment(entry: $0, when: $0.allDay ? .allDay : .later) }
    if later.isEmpty {
      FamQuiet(familyText("calendar.young.nothingTomorrow"))
    } else {
      VStack(spacing: 6) {
        ForEach(later) { moment in
          FamilyYoungCard(moment: moment, tomorrow: true, faces: loaded.faces, say: voice.say)
        }
      }
    }
  }

  /// Who can see this day, by their faces; pressing it says so aloud.
  private func seenBy(_ others: [FamilyFace]) -> some View {
    let seen = familyText("calendar.young.seenBy", ["names": familyList(others.map(\.said))])
    return Button { voice.say(seen) } label: {
      HStack(spacing: 10) {
        FamPeople(others.map(\.person), most: 6)
        Text(seen).famText(.note, \.inkMuted).multilineTextAlignment(.leading)
          .fixedSize(horizontal: false, vertical: true)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(.isButton)
    .accessibilityLabel(seen)
  }

  // MARK: - Reads

  /// The day is read again when the child comes back to it and every five minutes while it can
  /// be seen, so "Now" and "Next" move on and a screen left open overnight shows the new day.
  @MainActor private func keepFresh() async {
    guard scenePhase == .active else { return }
    while !Task.isCancelled {
      try? await Task.sleep(for: .seconds(5 * 60))
      guard !Task.isCancelled else { return }
      revision += 1
    }
  }

  @MainActor private func load() async {
    let now = Date()
    let start = FamilyDay.startOfDay(now)
    let query = "?from=" + FamilyDay.iso(start) + "&to=" + FamilyDay.iso(FamilyDay.adding(days: 2, to: start))
    do {
      async let rooms = try? await api.get("/api/v1/messaging/channels")
      let week = try await api.get("/api/v1/comms/calendar/team-week" + query)
      let channels = await rooms
      guard !Task.isCancelled, api.isActive else { return }
      let people = FamilyFace.all(week)
      let own = people.first(where: \.isSelf)?.id ?? viewer.userID
      let days = FamilyWeek.layout(week, start: start, count: 2).map { $0.shown(for: own) }
      let chat = channels.flatMap { FamilyHousehold.mainChat($0.items) }.map { FamilyRoute.conversation($0.id) }
      phase = .loaded(Loaded(
        today: days[0], tomorrow: days[1], faces: FamilyFace.byID(people), others: people.filter { !$0.isSelf },
        chat: chat ?? FamilyRoute.chats, now: now))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      // A check that failed leaves the day that is showing.
      if case .loaded = phase { return }
      phase = .failed(familyText("calendar.weekError"))
    }
  }
}
