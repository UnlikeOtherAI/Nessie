import Foundation

/// Controlled text only: never evidence of microphone capture or recognition.
@main enum SeedSimulatorDelivery {
    static func main() throws {
        guard CommandLine.arguments.count == 2,
              CommandLine.arguments[1].contains("/CoreSimulator/Devices/") else {
            fatalError("Pass this test app's simulator App Group directory")
        }
        let store = KeyboardHandoff(root: URL(fileURLWithPath: CommandLine.arguments[1]))
        guard let request = try store.current(), try store.claim(request.id) else {
            fatalError("Start from the installed keyboard first")
        }
        let finished = try store.finish(request.id, text: "Hello from the controlled keyboard test.")
        precondition(finished)
        print("Published controlled test text; no microphone or recognition was exercised")
    }
}
