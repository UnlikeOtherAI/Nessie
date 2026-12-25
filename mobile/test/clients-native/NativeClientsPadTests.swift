import UIKit
import XCTest

final class NativeClientsPadTests: ClientsFixtureCase {
    override func setUpWithError() throws {
        try XCTSkipUnless(UIDevice.current.userInterfaceIdiom == .pad, "Requires iPad")
        try launchFixture(.landscapeLeft)
        let landscape = NSPredicate { [self] _, _ in app.frame.width > app.frame.height }
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: landscape, evaluatedWith: app)], timeout: 20), .completed)
    }

    private func showQueueRow(_ row: XCUIElement, beside dashboard: XCUIElement) {
        _ = row.waitForExistence(timeout: 10)
        // Scroll the detail column without disturbing either navigation column.
        let start = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.8))
        let end = app.coordinate(withNormalizedOffset: CGVector(dx: 0.8, dy: 0.45))
        for _ in 0..<12 {
            if row.exists && row.isHittable { break }
            start.press(forDuration: 0.05, thenDragTo: end)
        }
        XCTAssertTrue(row.exists && row.isHittable, app.debugDescription)
        XCTAssertTrue(dashboard.isHittable, app.debugDescription)
        XCTAssertGreaterThan(row.frame.midX, dashboard.frame.maxX)
    }

    /// The leading column starts on the list of the open section, with the sections one step back.
    private func openClients() {
        if clientsMenu.exists { return }
        let sections = element("nessie.interface.sections")
        if !sections.exists { app.navigationBars.buttons["BackButton"].firstMatch.waitAndTap() }
        XCTAssertTrue(sections.waitForExistence(timeout: 15), app.debugDescription)
        sections.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Clients'")).firstMatch.waitAndTap()
        XCTAssertTrue(clientsMenu.waitForExistence(timeout: 15), app.debugDescription)
    }

    func testSplitDashboard() throws {
        openClients()
        let dashboard = clientsMenu.buttons.matching(NSPredicate(format: "label BEGINSWITH[c] %@", "Dashboard")).firstMatch
        XCTAssertTrue(dashboard.waitForExistence(timeout: 30), app.debugDescription)
        dashboard.tap()
        XCTAssertTrue(page.waitForExistence(timeout: 20), app.debugDescription)
        let row = nativePage().buttons.matching(NSPredicate(format: "label CONTAINS %@", "Casey Morgan")).firstMatch
        showQueueRow(row, beside: dashboard)
        capture("clients-dashboard-ipad-landscape")
        row.tap()
        let receipt = "Fixture receipt " + (try fixture().marker)
        let message = page.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", receipt)).firstMatch
        showQueueRow(message, beside: dashboard)
        dashboard.tap()
        showQueueRow(row, beside: dashboard)
    }
}
