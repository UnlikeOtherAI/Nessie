import Foundation

// Checks when a prepared Computers change may be confirmed, without a screen.
// Run on a Mac with `python3 mobile/test/native-executor-review/run.py`.

var failures = 0
func check(_ condition: Bool, _ message: String, line: Int = #line) {
  if !condition {
    failures += 1
    print("FAIL line \(line): \(message)")
  }
}

func rules(
  promotion: Bool = false, status: String = "pending", verifies: Bool = true, method: String = "password",
  reviewable: Bool = true, policyFound: Bool = true, grantReady: Bool = true, busy: Bool = false,
  password: String = "", challenge: String = "", code: String = "", needsAuthenticator: Bool = false,
  authenticator: String = ""
) -> NativeExecutorConfirmRules {
  NativeExecutorConfirmRules(
    isPromotion: promotion, status: status, requiresVerification: verifies, method: method,
    reviewable: reviewable, policyFound: policyFound, grantReady: grantReady, busy: busy, password: password,
    challenge: challenge, code: code, needsAuthenticator: needsAuthenticator, authenticator: authenticator)
}

// MARK: Password, and the first press of an emailed code

for promotion in [false, true] {
  let empty = rules(promotion: promotion)
  check(empty.usesPassword && !empty.sendsCode, "a password account is asked for the password")
  check(!empty.canConfirm, "no password yet")
  check(rules(promotion: promotion, password: "hunter2").canConfirm, "password typed")

  let before = rules(promotion: promotion, method: "sso_code")
  check(before.usesCode && !before.usesPassword, "an emailed code, never a password")
  check(before.sendsCode && before.canConfirm, "the first press only asks for the code")
}

// MARK: A sent code

func sent(_ code: String, needs: Bool = false, authenticator: String = "") -> NativeExecutorConfirmRules {
  rules(
    promotion: true, method: "sso_code", challenge: "challenge", code: code, needsAuthenticator: needs,
    authenticator: authenticator)
}
check(!sent("").sendsCode, "a sent code is confirmed, not asked again")
for code in ["", "12345", "1234567", "12345a"] { check(!sent(code).canConfirm, "not six digits: \(code)") }
check(sent("123456").canConfirm, "six digits")
check(!sent("123456", needs: true).canConfirm, "authenticator missing")
check(sent("123456", needs: true, authenticator: "654321").canConfirm, "both codes")

// MARK: Proof this app cannot ask for

for promotion in [false, true] {
  let unavailable = rules(promotion: promotion, method: "unavailable", password: "hunter2")
  check(unavailable.unsupported && !unavailable.canConfirm, "only cancelling is left")
}
check(rules(verifies: false, method: "unavailable").canConfirm, "no proof needed")

// MARK: Access change against promotion

check(!rules(verifies: false, reviewable: false).canConfirm, "a change this app cannot describe")
check(!rules(verifies: false, policyFound: false).canConfirm, "permissions not found")
check(!rules(verifies: false, grantReady: false).canConfirm, "permissions not approved")
check(
  rules(promotion: true, verifies: false, reviewable: false, policyFound: false, grantReady: false).canConfirm,
  "a promotion has no permissions to read")

// MARK: Nothing to confirm

check(!rules(verifies: false, busy: true).canConfirm, "busy")
check(!rules(verifies: false, status: "").canConfirm, "nothing loaded")
check(!rules(verifies: false, status: "confirmed").canConfirm, "already answered")

if failures > 0 {
  print("\(failures) failed")
  exit(1)
}
print("Nessie Computer review rules: all checks passed")
