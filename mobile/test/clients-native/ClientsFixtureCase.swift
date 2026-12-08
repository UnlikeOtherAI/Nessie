import UIKit
import XCTest

class ClientsFixtureCase: XCTestCase {
    let app = XCUIApplication(bundleIdentifier: "com.unlikeotherai.nessie")
    let pageID = "nessie.native.clients"
    var page: XCUIElement { app.descendants(matching: .any)[pageID].firstMatch }
    var clientsMenu: XCUIElement {
        app.descendants(matching: .any).matching(identifier: "nessie.interface.navigation")
            .matching(NSPredicate(format: "label == %@", "Clients")).firstMatch
    }

    struct FixtureState: Decodable {
        struct FirstEmail: Decodable {
            let attempts: Int
            let refused: Int
            let mismatches: Int
            let originalKey: String?
        }
        let grants: [String]
        let dashboardQueueReads: Int
        let marker: String
        let replies: Int
        let denied: Bool
        let markedRead: Bool
        let previews: Int
        let staleWrites: Int
        let outboxBody: String
        let firstEmail: FirstEmail
    }

    func fixture(_ action: String? = nil) throws -> FixtureState {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:6517/__clients-fixture")!)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        if let action {
            request.httpMethod = "POST"
            request.setValue(action, forHTTPHeaderField: "X-Clients-Fixture")
        }
        let done = expectation(description: "loopback Clients fixture")
        var result: Result<FixtureState, Error>?
        URLSession.shared.dataTask(with: request) { data, response, error in
            result = Result {
                if let error { throw error }
                guard (response as? HTTPURLResponse)?.statusCode == 200, let data else {
                    throw NSError(domain: "NativeClientsFixture", code: 1)
                }
                return try JSONDecoder().decode(FixtureState.self, from: data)
            }
            done.fulfill()
        }.resume()
        wait(for: [done], timeout: 15)
        return try XCTUnwrap(result).get()
    }

    func launchFixture(_ orientation: UIDeviceOrientation) throws {
        continueAfterFailure = false
        app.terminate()
        _ = try fixture("reset")
        XCUIDevice.shared.orientation = orientation
        app.launchArguments = ["-AppleLanguages", "(en-GB)", "-AppleLocale", "en_GB", "-AppleInterfaceStyle", "Light"]
        launchApp()
    }

    func launchApp() {
        app.launch()
        if ProcessInfo.processInfo.environment["CLIENTS_UNSIGNED_SIMULATOR"] == "1" {
            let warning = app.staticTexts["redbox-error"]
            if warning.waitForExistence(timeout: 10),
               warning.label.contains("[expo-notifications] Error reading persisted server registration info"),
               ["A required entitlement isn't present", "A required entitlement is not present"]
                    .contains(where: warning.label.contains) {
                let devMenu = app.staticTexts.matching(NSPredicate(format: "label BEGINSWITH %@", "Runtime version: exposdk:"))
                if devMenu.firstMatch.exists { app.buttons["Close"].firstMatch.tap() }
                app.buttons["redbox-dismiss"].tap()
            }
        }
    }

    func nativePage() -> XCUIElement {
        XCTAssertTrue(page.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertFalse(app.webViews.descendants(matching: .any)[pageID].exists)
        return page
    }

    func assertMailGrant(_ path: String) throws {
        XCTAssertTrue(try fixture().grants.contains(path), path)
    }

    func capture(_ name: String) {
        let image = XCTAttachment(screenshot: app.screenshot())
        image.name = name
        image.lifetime = .keepAlways
        add(image)
    }

    func assertDashboardQueueSettles(at count: Int) throws {
        XCTAssertEqual(try fixture().dashboardQueueReads, count)
        // Keep the rendered rows visible across several SwiftUI layout cycles.
        RunLoop.current.run(until: Date(timeIntervalSinceNow: 1))
        XCTAssertEqual(try fixture().dashboardQueueReads, count)
    }
}


extension XCUIElement {
    func waitAndTap() {
        let tappable = NSPredicate { [self] _, _ in exists && isHittable && isEnabled }
        let ready = XCTNSPredicateExpectation(predicate: tappable, object: self)
        XCTAssertEqual(XCTWaiter.wait(for: [ready], timeout: 15), .completed)
        tap()
    }
}
