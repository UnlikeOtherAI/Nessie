import SwiftUI

/// An isolated destination app for exercising the real installed keyboard.
@main struct KeyboardTestHost: App {
    @State private var text = ""
    @State private var password = ""
    var body: some Scene {
        WindowGroup {
            NavigationStack { VStack(alignment: .leading, spacing: 20) {
                Text("Keyboard acceptance host").font(.title)
                Text("Use the globe key to select Nessie Dictation. This app neither saves nor sends text.")
                TextEditor(text: $text).border(.secondary).accessibilityLabel("Dictation destination")
                NavigationLink("Secure field") {
                    SecureField("Secure field", text: $password).textFieldStyle(.roundedBorder).padding()
                }
                Text(text).accessibilityIdentifier("inserted-text")
            }.padding() }
        }
    }
}
