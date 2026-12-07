import UIKit
import XCTest

final class NativeClientsPadTests: ClientsFixtureCase {
    private var web: XCUIElement { app.webViews.firstMatch }
    private var clients: XCUIElement { web.links["Clients"].firstMatch }
    private var dashboard: XCUIElement { web.links["Dashboard"].firstMatch }

    override func setUpWithError() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Requires iPad")
        try launchFixture(.landscapeLeft)
        let landscape = NSPredicate { [self] _, _ in app.frame.width > app.frame.height }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: landscape, evaluatedWith: app)], timeout: 20), .completed)
        XCTAssertTrue(clients.waitForExistence(timeout: 90), app.debugDescription)
        clients.tap()
        XCTAssertTrue(dashboard.waitForExistence(timeout: 15), app.debugDescription)
        XCTAssertGreaterThan(dashboard.frame.midX, clients.frame.midX)
        dashboard.tap()
    }

    private func showQueueRow(_ row: XCUIElement) {
        _ = row.waitForExistence(timeout: 10)
        // Scroll the detail column without disturbing either navigation column.
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.8))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.45))
        for _ in 0..<12 {
            if row.exists && row.isHittable { break }
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(row.exists && row.isHittable, app.debugDescription)
        XCTAssertTrue(clients.isHittable && dashboard.isHittable, app.debugDescription)
        XCTAssertGreaterThan(row.frame.midX, dashboard.frame.maxX)
    }

    func testBeforeSplitDashboard() {
        let row = web.links.matching(NSPredicate(format: "label CONTAINS %@", "Casey Morgan")).firstMatch
        showQueueRow(row)
        XCTAssertFalse(page.exists)
        capture("clients-dashboard-ipad-landscape-before")
    }

    func testSplitDashboard() throws {
        XCTAssertTrue(page.waitForExistence(timeout: 20), app.debugDescription)
        XCTAssertFalse(web.descendants(matching: .any)[pageID].exists)
        let row = page.buttons.matching(NSPredicate(format: "label CONTAINS %@", "Casey Morgan")).firstMatch
        showQueueRow(row)
        capture("clients-dashboard-ipad-landscape-after")
        row.tap()
        let receipt = "Fixture receipt " + (try fixture().marker)
        let message = page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", receipt)).firstMatch
        showQueueRow(message)
        dashboard.tap()
        showQueueRow(row)
    }
}
