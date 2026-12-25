import XCTest
import CoreGraphics

final class NativeTabletTests: InstalledAppCase {
    /// The account picture, in the bar of the list column.
    private func accounts() -> [XCUIElement] {
        app.buttons.matching(NSPredicate(format: "identifier == 'nessie.channels.account' OR label == 'Open account'"))
            .allElementsBoundByIndex.filter { $0.isHittable }
    }

    private func orient(_ orientation: UIDeviceOrientation) {
        XCUIDevice.shared.orientation = orientation
        let landscape = orientation == .landscapeLeft || orientation == .landscapeRight
        let resized = NSPredicate { [self] _, _ in (app.frame.width > app.frame.height) == landscape }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: resized, evaluatedWith: app)], timeout: 15), .completed)
    }

    func testTabletUserMenu() throws {
        try checkTabletUserMenu([.portrait])
    }

    func testTabletLandscapeMenu() throws {
        try checkTabletUserMenu([.landscapeLeft])
    }

    private var signOut: XCUIElement {
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Sign out'")).firstMatch
    }

    private func checkTabletUserMenu(_ orientations: [UIDeviceOrientation]) throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        launchSignedIn()
        waitUntil(90) { [self] in !accounts().isEmpty }
        for orientation in orientations {
            orient(orientation)
            waitUntil { [self] in accounts().count == 1 }
            let button = try XCTUnwrap(accounts().first)
            XCTAssertLessThan(button.frame.midX, app.frame.width * 0.5)
            XCTAssertLessThan(button.frame.midY, 140)
            button.tap()
            XCTAssertTrue(signOut.waitForExistence(timeout: 10))
            capture(orientation == .portrait ? "tablet-menu-portrait" : "tablet-menu-landscape")
            app.buttons["Done"].firstMatch.waitAndTap()
            XCTAssertTrue(signOut.waitForNonExistence(timeout: 10))
            waitUntil { [self] in accounts().count == 1 }
            capture(orientation == .portrait ? "tablet-portrait" : "tablet-landscape")
        }
        XCUIDevice.shared.orientation = .portrait
    }

    /// Signing out leads to the sign-in screen, and the same code leads back in.
    func testTabletSignOut() throws {
        continueAfterFailure = false
        XCUIDevice.shared.orientation = .portrait
        launchSignedIn()
        waitUntil(90) { [self] in !accounts().isEmpty }
        try XCTUnwrap(accounts().first).tap()
        XCTAssertTrue(signOut.waitForExistence(timeout: 10))
        for _ in 0..<4 where !signOut.isHittable { app.swipeUp() }
        signOut.tap()
        let question = app.descendants(matching: .any).matching(NSPredicate(format:
            "label == 'Sign out of this account?'")).firstMatch
        XCTAssertTrue(question.waitForExistence(timeout: 10), app.debugDescription)
        waitUntil { [self] in hittable("Sign out") != nil }
        hittable("Sign out")?.tap()
        XCTAssertTrue(app.buttons["One-off login code"].firstMatch.waitForExistence(timeout: 30),
                      app.debugDescription)
        XCTAssertTrue(accounts().isEmpty)
        capture("tablet-signed-out")
        signInIfNeeded()
    }

    private func assertOriginalColours(_ element: XCUIElement) throws {
        let image = try XCTUnwrap(element.screenshot().image.cgImage)
        var pixels = [UInt8](repeating: 0, count: image.width * image.height * 4)
        pixels.withUnsafeMutableBytes { buffer in
            let context = CGContext(data: buffer.baseAddress, width: image.width, height: image.height,
                                    bitsPerComponent: 8, bytesPerRow: image.width * 4,
                                    space: CGColorSpaceCreateDeviceRGB(),
                                    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
                                        | CGBitmapInfo.byteOrder32Big.rawValue)
            context?.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        }
        let warmPixels = stride(from: 0, to: pixels.count, by: 4).filter {
            pixels[$0] > 180 && pixels[$0 + 1] > 60 && pixels[$0 + 1] < 180 && pixels[$0 + 2] < 100
        }.count
        XCTAssertGreaterThan(warmPixels, 8, "The orange fixture photo/emoji must retain its colours, not the blue tab tint")
    }

    func testProjectShortcut() throws {
        continueAfterFailure = false
        launchSignedIn()
        waitUntil(90) { [self] in tabButton("Delivery") != nil }
        try assertOriginalColours(XCTUnwrap(tabButton("Delivery")))
        capture("project-shortcut-photo")
        try XCTUnwrap(tabButton("Delivery")).tap()
        waitUntil(30) { [self] in hittable("Board") != nil }
        let settings = app.buttons["Settings"].firstMatch
        for _ in 0..<4 where !settings.isHittable { hittable("Board")?.swipeLeft() }
        settings.waitAndTap()
        let toggle = app.switches["Add to sidebar/tab bar"].firstMatch
        for _ in 0..<12 where !(toggle.exists && toggle.isHittable) { app.swipeUp() }
        XCTAssertEqual(toggle.value as? String, "1", app.debugDescription)
        // The row carries the switch at its trailing edge.
        let control = toggle.coordinate(withNormalizedOffset: CGVector(dx: 0.9, dy: 0.5))
        control.tap()
        // The bar follows with the next reading of the person's record, 15 seconds apart.
        waitUntil(30) { [self] in tabButton("Delivery") == nil }
        waitUntil { toggle.exists && toggle.isHittable && toggle.value as? String == "0" }
        control.tap()
        waitUntil(30) { [self] in tabButton("Delivery") != nil }
        waitUntil { [self] in tabButton("More") != nil }
        try XCTUnwrap(tabButton("More")).tap()
        XCTAssertTrue(app.buttons["Docs"].firstMatch.waitForExistence(timeout: 10), app.debugDescription)
        capture("project-shortcut-more")
    }

    func testPhoneTabs() {
        continueAfterFailure = false
        launchSignedIn()
        waitUntil(90) { [self] in tabButton("Projects") != nil }
        capture("phone-tabs")
    }
}
