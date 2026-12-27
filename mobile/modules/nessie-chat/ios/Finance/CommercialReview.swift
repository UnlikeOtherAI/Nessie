import NessieUI
import SwiftUI

func commercialCopy(_ key: String, _ values: [String: String] = [:]) -> String {
  financeCopy("financeNativeActions." + key, values)
}

/// Says what to change when dates, a rule set or an e-invoicing mandate stopped a preparation.
private func commercialRemedy(_ refusal: ChatValue) -> String? {
  let keys = [
    "later_rules": "laterRulesRemedy", "outside_rules": "dateRemedy", "credit_rules_ended": "creditRulesEnded",
    "credit_rules_differ": "creditRulesDiffer", "e_invoicing_required": "eInvoicingRemedy"
  ]
  return keys[refusal["reason"].text].map {
    commercialCopy($0, [
      "from": financeDate(refusal["effectiveFrom"].text), "through": financeDate(refusal["effectiveThrough"].text)
    ])
  }
}

struct CommercialReview: View {
  let source: CommercialSource
  let current: () -> Bool
  @State private var showing = false
  @State private var facts: CommercialFacts?
  @State private var stored = ChatValue.null
  @State private var input = ChatValue.null
  @State private var command = ChatValue.null
  @State private var reviewed = ChatValue.null
  @State private var state = ""
  @State private var refusal = ChatValue.null
  @State private var busy = false
  @State private var step = 0
  @State private var writer: Task<Void, Never>?
  @State private var visible = false

  private var active: Bool { visible && current() }
  private var attempt: ChatValue { stored["attempt"] }
  private var result: String { attempt["receipt"]["resultId"].text }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if showing {
        if busy { NessieSpinner(commercialCopy("preparation.working")) }
        if !state.isEmpty {
          NessieNotice(commercialCopy(state), tone: .warning).nessiePageMargin()
        }
        if state == "refused", let remedy = commercialRemedy(refusal) {
          NessieNotice(remedy).nessiePageMargin()
        }
        if attempt != .null {
          outcome
        } else if let facts {
          if reviewed != .null {
            CommercialSummary(facts: facts, fields: input["fields"], command: command, review: reviewed)
            NessieSection {
              NessieNotice(commercialCopy("preparation.reviewed"))
              NessieButton(commercialCopy("preparation.prepare"), variant: .primary) { perform(.submit) }
              NessieButton(commercialCopy("editFacts")) { reviewed = .null; state = "" }
            }
          } else {
            CommercialForm(facts: facts, step: $step, input: Binding(get: { input }, set: change), check: check)
          }
        } else if !busy {
          NessieButton(commercialCopy("reload")) { open() }.nessiePageMargin()
        }
        if facts == nil && attempt == .null && !busy {
          NessieButton(commercialCopy("reviewIssuer")) {
            if active { source.session.open(source.books.entities.path("/admin/finance?section=issuer")) }
          }.nessiePageMargin()
        }
        NessieButton(commercialCopy("close")) { close() }.nessiePageMargin()
      } else {
        NessieButton(commercialCopy(source.credit ? "reviewCredit" : "reviewInvoice")) {
          open()
        }.nessiePageMargin()
      }
    }
    .disabled(busy)
    .onAppear { visible = true }
    .onDisappear { visible = false }
  }

  private var outcome: some View {
    NessieSection {
      if result.isEmpty {
        NessieNotice(commercialCopy("pendingExplanation"))
        NessieButton(commercialCopy("checkOutcome")) { perform(.check) }
        if state == "retryReady" {
          NessieButton(commercialCopy("preparation.retry")) { perform(.retry) }
        }
      } else {
        NessieNotice(commercialCopy("preparation.numbered"), tone: .success)
        NessieButton(commercialCopy("preparation.resume")) {
          if active { source.session.open(source.books.entities.path(source.inventory + "/" + result)) }
        }
        if source.credit && stored["history"].items.count < 100 {
          NessieButton(commercialCopy("newCreditReview")) { another() }
        }
      }
    }
  }

  private func open() {
    guard active, !busy else { return }
    showing = true
    busy = true
    step = 0
    state = ""
    facts = nil
    reviewed = .null
    Task {
      defer { busy = false }
      do {
        await writer?.value
        stored = try await source.journal.read()
        input = stored["input"]
        guard active, attempt == .null else { return }
        facts = try await source.load()
      } catch { state = (error as? DraftStateError)?.state ?? "sourceUnavailable" }
    }
  }

  private func change(_ value: ChatValue) {
    guard active, !busy, reviewed == .null, attempt == .null else { return }
    input = value
    state = ""
    let previous = writer
    writer = Task {
      await previous?.value
      guard attempt == .null, value == input, source.session.active else { return }
      do {
        stored = try await source.journal.save(stored.settingField("input", value), replacing: stored)
      } catch { state = (error as? DraftStateError)?.state ?? "storage" }
    }
  }

  private func close() {
    busy = true
    Task {
      await writer?.value
      if stored["input"] == input { showing = false } else { state = "storage" }
      busy = false
    }
  }

  private func check() {
    guard active, !busy, let facts else { return }
    guard let request = facts.command(input, key: UUID().uuidString.lowercased()) else { state = "invalid"; return }
    busy = true
    state = ""
    Task {
      defer { busy = false }
      await writer?.value
      guard active, stored["input"] == input else { state = "storage"; return }
      do {
        let review = try await source.review(request, facts: facts)
        guard active else { return }
        command = request
        reviewed = review
      } catch {
        state = (error as? DraftStateError)?.state ?? "failed"
      }
    }
  }

  private func perform(_ mode: JournalMode) {
    guard active, !busy, source.books.allows(source.kind, "create") else { return }
    busy = true
    state = ""
    Task {
      defer { busy = false }
      do {
        if mode == .submit {
          guard reviewed != .null, attempt == .null, command != .null,
            source.credit || command["expectedDraftRevision"] == source.record["revision"]
          else { throw DraftStateError("sourceRemedy") }
          stored = try await source.journal.stage(command, review: reviewed, previous: stored)
        }
        stored = try await source.journal.finish(stored, endpoint: source.endpoint, mode: mode, current: { active })
      } catch let error as ChatFailure where mode != .check && error.refusedDefinitively
        && preparationRefusals.contains(error.code) {
        do {
          stored = try await source.journal.save(stored.settingField("attempt", nil), replacing: stored)
          reviewed = .null
          facts = nil
          refusal = error.details
          state = "refused"
        } catch { state = "storage" }
      } catch {
        state = (error as? DraftStateError)?.state ?? (attempt == .null ? "storage" : "pending")
      }
    }
  }

  private func another() {
    guard active, !busy, !result.isEmpty else { return }
    let history = stored["history"].items + [attempt]
    busy = true
    Task {
      do {
        stored = try await source.journal.save(.object(["history": .array(history)]), replacing: stored)
        busy = false
        open()
      } catch { state = "storage"; busy = false }
    }
  }
}
