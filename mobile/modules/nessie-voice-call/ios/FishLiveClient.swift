import Foundation

/// Fish Audio's live voice (`admin/src/facades/voice/fish-live-transport.ts`): sound both ways on one socket,
/// the words of each turn, and the replies Nessie asks it to say. The one-call credential travels as the
/// socket's subprotocol and nowhere else.
final class FishLiveClient: VoiceLiveClient {
    enum Event {
        /// What the person is still saying.
        case hearing(String)
        /// A finished turn of the person's, to be answered.
        case turn(id: String, text: String)
        case speaking(Bool)
        /// An answer ended; `heard` is what was actually said aloud.
        case replied(heard: String?)
        case ended
    }

    private static let socketUrl = "wss://api.fish.audio/v1/duplex/converse"
    /// `FISH_LIVE_VOICES` in `packages/schemas/src/voice.ts`.
    private static let voices = [
        "Clara": "1c8ce946e6c847e6a3b32a88cce2a1e4", "Nora": "ea43bb2019214265a675f69fe4bcc14e",
        "Owen": "a47bfeff3bc1493cb92a04c8fe4eb762", "Marco": "b905eff67d954eb7bbe0754e6e62b3ea",
        "Milo": "f022291776c7474eb71403c454142ba6", "Jonah": "c2bc3b0c9c7943f3a49e5b7cdb730792",
        "Harper": "95df3b76803249da8b36795a55e9a535", "Patricia": "c4e84d4cd97b4153bcd78560460f1c61",
        "Maddie": "90f9c20fa030430c85ddf3b6608ed1ad", "Ethan": "283c705d24334216964ff9ec67c6b987",
        "Tyler": "6b352181d9064977b3ec46de5cf01b39", "Brianna": "d50f7dccfb994c238f639be665dc325b"
    ]

    private let audio = VoiceAudioPipeline()
    private let token: String
    private let voiceName: String
    private let lock = NSLock()
    private var session: URLSession?
    private var task: URLSessionWebSocketTask?
    private var live = false
    private var closed = false
    private var waiting = 0
    private var onEvent: ((Event) -> Void)?

    init(token: String, voiceName: String) throws {
        guard token.range(of: "^ek-fish-[A-Za-z0-9_-]+$", options: .regularExpression) != nil else {
            throw NessieVoiceApiError.malformedResponse
        }
        self.token = token
        self.voiceName = voiceName
        audio.isReady = { [weak self] in self?.isLive == true }
        audio.onAudio = { [weak self] data in
            guard self?.isLive == true else { return }
            self?.send(["type": "audio", "data": data])
        }
        audio.onFailure = { [weak self] _ in self?.fail() }
    }

    private var isLive: Bool { lock.withLock { live && !closed } }

    /// Opens the socket and waits for the call to start. Audio waits for CallKit.
    func connect(onEvent: @escaping (Event) -> Void) async throws {
        self.onEvent = onEvent
        guard let url = URL(string: Self.socketUrl) else { throw NessieVoiceApiError.malformedResponse }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        let next = URLSession(configuration: configuration)
        let socket = next.webSocketTask(with: url, protocols: ["bearer", token])
        socket.maximumMessageSize = VoiceMsgPack.maxFrame
        lock.withLock {
            session = next
            task = socket
        }
        audio.observeRouteChanges()
        socket.resume()
        listen(socket)
        var start: [String: Any] = [
            "type": "session.start",
            "audio": ["encoding": "pcm_s16le", "sample_rate": 16_000, "output_sample_rate": 24_000],
            "turns": ["interim": true]
        ]
        if let voice = Self.voices[voiceName] { start["voice"] = ["reference_id": voice] }
        send(start)

        let deadline = Date().addingTimeInterval(15)
        while !isLive, !lock.withLock({ closed }), Date() < deadline {
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        guard isLive else { throw GeminiLiveError.setupTimedOut }
    }

    func activateAudio() throws {
        guard !lock.withLock({ closed }) else { return }
        try audio.activate()
    }

    func deactivateAudio() { audio.deactivate() }

    func setInputMuted(_ isMuted: Bool) { audio.setInputMuted(isMuted) }

    func setHeld(_ isHeld: Bool) { audio.setHeld(isHeld) }

    /// Has Fish say an answer. 1,024 scalars fit in one bounded frame whatever the language.
    func speak(_ text: String) {
        guard isLive else { return }
        let replyId = UUID().uuidString.lowercased()
        let scalars = Array(text.unicodeScalars)
        for start in stride(from: 0, to: scalars.count, by: 1_024) {
            let end = min(scalars.count, start + 1_024)
            var part = String.UnicodeScalarView()
            part.append(contentsOf: scalars[start..<end])
            send(["type": "reply.text", "reply_id": replyId, "text": String(part), "last": end == scalars.count])
        }
    }

    func stop() async {
        shutDown()
        audio.shutDown()
    }

    private func shutDown() {
        let (socket, held) = lock.withLock {
            closed = true
            defer {
                task = nil
                session = nil
            }
            return (task, session)
        }
        socket?.cancel(with: .normalClosure, reason: nil)
        held?.invalidateAndCancel()
    }

    private func fail() {
        guard !lock.withLock({ closed }) else { return }
        shutDown()
        audio.shutDown()
        onEvent?(.ended)
    }

    private func send(_ frame: [String: Any]) {
        let data = VoiceMsgPack.encode(frame)
        let (socket, backlog) = lock.withLock {
            waiting += data.count
            return (closed ? nil : task, waiting)
        }
        guard let socket else { return }
        // A link that cannot keep up would only fall further behind.
        guard backlog <= VoiceMsgPack.maxFrame else { return fail() }
        socket.send(.data(data)) { [weak self] _ in
            guard let self else { return }
            self.lock.withLock { self.waiting -= data.count }
        }
    }

    private func listen(_ socket: URLSessionWebSocketTask) {
        socket.receive { [weak self] result in
            guard let self, !self.lock.withLock({ self.closed }) else { return }
            guard case .success(let message) = result, case .data(let data) = message,
                  let frame = VoiceMsgPack.decode(data) as? [String: Any] else { return self.fail() }
            self.handle(frame)
            self.listen(socket)
        }
    }

    private func handle(_ frame: [String: Any]) {
        switch frame["type"] as? String {
        case "session.started":
            let repeated = lock.withLock {
                defer { live = true }
                return live
            }
            if repeated { return fail() }
            do {
                try audio.startCapture()
            } catch {
                fail()
            }
        case "audio":
            guard isLive, let bytes = frame["data"] as? Data, bytes.count % 2 == 0 else { return fail() }
            audio.play(bytes)
        case "turn.interim":
            if let text = frame["text"] as? String { onEvent?(.hearing(text)) }
        case "turn.committed":
            guard isLive, frame["kind"] as? String == "turn", let id = frame["turn_id"] as? String,
                  let text = (frame["text"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
                  !text.isEmpty else { return }
            onEvent?(.turn(id: id, text: text))
        case "reply.started":
            onEvent?(.speaking(true))
        case "reply.interrupted":
            audio.flush()
        case "reply.done":
            onEvent?(.replied(heard: frame["heard_text"] as? String))
        case "error":
            fail()
        default:
            break
        }
    }
}
