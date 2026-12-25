/// The live half of a call, whichever provider the server picked: its connection, and the phone's audio.
protocol VoiceLiveClient: AnyObject {
    func activateAudio() throws
    func deactivateAudio()
    func setInputMuted(_ isMuted: Bool)
    func setHeld(_ isHeld: Bool)
    /// Speaks a line the app produced rather than the person.
    func speak(_ text: String)
    func stop() async
}
