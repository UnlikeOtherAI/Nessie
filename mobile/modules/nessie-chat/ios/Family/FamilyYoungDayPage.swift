import AVFoundation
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
    Button { say(spoken) } label: {
      NessieCard {
        HStack(alignment: .top, spacing: NessieSpace.s12) {
          NessieIcon(daylight ? .sun : .moon, size: .xl, role: daylight ? .warning : .info)
          VStack(alignment: .leading, spacing: NessieSpace.s4) {
            if let label { NessiePill(label, tone: moment.when == .now ? .success : .accent) }
            Text(title).nessieText(.title, .ink).multilineTextAlignment(.leading)
            Text(words).nessieText(.body, .inkMuted)
            if !entry.location.isEmpty {
              Text(entry.location).nessieText(.body, .inkMuted).multilineTextAlignment(.leading)
            }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
          FamilyColourDots(colours: entry.named.isEmpty ? [nil] : people.map(\.colour))
          if people.isEmpty {
            NessieAvatar(name: familyText("calendar.wholeFamily"), icon: .users, size: .md)
          } else {
            NessieAvatarStack(names: people.map(\.name), size: .md)
          }
        }
      }
    }
    .buttonStyle(.nessiePressable)
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(.isButton)
    .accessibilityLabel(spoken)
    .nessiePageMargin()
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
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .cards, retry: { revision += 1 }, content: { day($0) })
    })
    .navigationTitle(familyText("calendar.myDay"))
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
      NessieEmptyState(
        familyText(hadSomething ? "calendar.young.allDone" : "calendar.young.nothingToday"),
        icon: hadSomething ? .checkCircle : .sun)
    } else {
      ForEach(moments) { moment in
        FamilyYoungCard(moment: moment, tomorrow: false, faces: loaded.faces, say: voice.say)
      }
    }
    NessieDisclosure(familyText("calendar.tomorrow"), isExpanded: $showsTomorrow) { tomorrow(loaded) }
    NessieButton(familyText("calendar.young.ask"), icon: .message, variant: .primary, fullWidth: true) {
      navigate(loaded.chat)
    }
    .nessiePageMargin()
    if !loaded.others.isEmpty { seenBy(loaded.others) }
  }

  @ViewBuilder private func tomorrow(_ loaded: Loaded) -> some View {
    let later = loaded.tomorrow.entries.filter { $0.kind != .item }
      .map { FamilyYoungMoment(entry: $0, when: $0.allDay ? .allDay : .later) }
    if later.isEmpty {
      Text(familyText("calendar.young.nothingTomorrow")).nessieText(.body, .inkMuted).nessiePageMargin()
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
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
      HStack(spacing: NessieSpace.s8) {
        FamilyColourDots(colours: others.map(\.colour))
        NessieAvatarStack(names: others.map(\.name), size: .sm, limit: 5)
        Text(seen).nessieText(.footnote, .inkMuted).multilineTextAlignment(.leading)
          .frame(maxWidth: .infinity, alignment: .leading)
      }
    }
    .buttonStyle(.nessieFade)
    .accessibilityElement(children: .ignore)
    .accessibilityAddTraits(.isButton)
    .accessibilityLabel(seen)
    .nessiePageMargin()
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
