package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*

/** The two invitations a parent sends: another grown-up (or parent), and a child. */
internal enum class FamilyInviteKind { GrownUp, Child }

/**
 * A whole address has something either side of one `@` and a dot in its domain; the server has the
 * last word.
 */
internal fun PageSession.familyEmailProblem(email: String): String? {
    val address = email.trim()
    if (address.isEmpty()) return famHouse("parents.invite.emailRequired")
    val parts = address.split('@')
    val whole = parts.size == 2 && parts[0].isNotEmpty() && '.' in parts[1] && !parts[1].startsWith('.') &&
        !parts[1].endsWith('.') && ' ' !in address
    return if (whole) null else famHouse("parents.invite.emailInvalid")
}

/** The wording the billing service writes its amounts in. */
internal fun PageSession.familyBillingLocale(): String {
    val language = copy.locale.language
    if (language != "en") return if (language in setOf("cs", "de", "es", "fr", "it")) language else "en-GB"
    return if (copy.locale.country == "US") "en-US" else "en-GB"
}

/**
 * What one more seat costs, when the billing display model says so for a per-seat plan. Null for
 * anyone who may not see billing and for any other plan: the sentence is then said without it.
 */
private suspend fun PageSession.familySeatPrice(): String? {
    val overview = familyOptional {
        projObj("/api/v1/billing-platform/billing/overview?locale=${familyBillingLocale()}")
    } ?: return null
    val section = overview.obj("sections").obj("subscription")
    if (section.text("state") != "confirmed") return null
    val monthly = section.obj("data").obj("plan").obj("monthly_subscription")
    if (monthly.text("charge_basis") != "per_seat" || monthly.text("amount_role") != "per_seat_unit") return null
    return monthly.text("display").ifEmpty { null }
}

/** [grownUps] is those in the family and invited, for the seat notice. */
@Composable
internal fun FamilyInviteSheet(
    session: PageSession,
    kind: FamilyInviteKind?,
    grownUps: Int,
    close: () -> Unit,
    initialParent: Boolean = false,
    sent: () -> Unit,
) {
    if (kind == null) return
    val child = kind == FamilyInviteKind.Child
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("parents.$key", *values)
    val actions = rememberActions()
    var name by remember(kind) { mutableStateOf("") }
    var email by remember(kind) { mutableStateOf("") }
    var parent by remember(kind) { mutableStateOf(initialParent) }
    var ageBand by remember(kind) { mutableStateOf("") }
    var nameProblem by remember(kind) { mutableStateOf<String?>(null) }
    var emailProblem by remember(kind) { mutableStateOf<String?>(null) }
    var price by remember { mutableStateOf<String?>(null) }
    if (!child) LaunchedEffect(session.route.owner) { price = session.familySeatPrice() }
    val busy = actions.busy != null

    fun send() {
        nameProblem = if (child && name.trim().isEmpty()) word("child.nameRequired") else null
        emailProblem = session.familyEmailProblem(email)
        if (nameProblem != null || emailProblem != null) return
        val body = JSONObject().put("email", email.trim())
        if (name.trim().isNotEmpty()) body.put("name", name.trim().take(120))
        if (child) {
            body.put("supervision", JSONObject().put("ageBand", ageBand.ifEmpty { JSONObject.NULL }))
        } else if (parent) {
            body.put("teamRole", "admin")
        }
        val refused = session.famHouse("forms.actionFailed")
        actions.submitRecovering("family-invite", { session.familyRefusalText(it, refused) }) {
            try {
                session.post(session.familyInvitationsPath(), body)
                sent()
            } catch (failure: PageFailure) {
                // An address the server will not take is said at its field, not above the form.
                if (failure.details?.optJSONObject("fieldErrors")?.has("email") != true) throw failure
                emailProblem = session.famHouse("forms.invalidField")
            }
        }
    }

    NessieSheet(
        title = word(if (child) "child.title" else "invite.title"), isPresented = true, onClose = close,
        size = NessieSheetSize.Large,
        confirm = NessieSheetAction(
            word(if (child) "child.send" else "invite.send"), enabled = !busy, isLoading = busy, onClick = ::send,
        ),
    ) {
        actions.error?.let { FamilyRefusalLine(it) }
        val address: @Composable (String?) -> Unit = { help ->
            NessiePageMargin {
                NessieFormField(word("invite.email"), isRequired = true, help = help, error = emailProblem) {
                    NessieTextField(
                        email, { email = it }, word("invite.email"), hasError = emailProblem != null,
                        keyboardOptions = KeyboardOptions(
                            capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false,
                            keyboardType = KeyboardType.Email,
                        ),
                    )
                }
            }
        }
        if (child) {
            NessiePageMargin {
                NessieFormField(word("child.name"), isRequired = true, error = nameProblem) {
                    NessieTextField(name, { name = it }, word("child.name"), hasError = nameProblem != null)
                }
            }
            address(word("child.emailHint"))
            NessiePageMargin {
                NessieFormField(
                    session.famHome("shell.supervision.ageBand"),
                    help = session.famHome("shell.supervision.ageBandHint"),
                ) {
                    NessieSelect(
                        session.famHome("shell.supervision.ageBand"), ageBand, { ageBand = it },
                        listOf(NessieOption("", session.famHome("shell.supervision.ageBandNone"))) +
                            familyAgeBands.map { NessieOption(it, session.familyAgeBandName(it)) },
                    )
                }
            }
            NessiePageMargin {
                NessieNotice(word("child.notice", "name" to name.trim().ifEmpty { word("child.them") }))
            }
        } else {
            NessieSection(title = word("invite.who")) {
                listOf(true to "parent", false to "grown-up").forEach { (value, key) ->
                    NessieChoiceRow(
                        word("invite.roles.$key.label"), isSelected = parent == value, onClick = { parent = value },
                        detail = word("invite.roles.$key.hint"),
                    )
                }
            }
            address(null)
            NessiePageMargin {
                NessieFormField(word("invite.nameOptional")) {
                    NessieTextField(name, { name = it }, word("invite.nameOptional"))
                }
            }
            val known = price
            NessiePageMargin {
                NessieNotice(when {
                    grownUps < FAMILY_INCLUDED_GROWN_UPS -> word("seat.included")
                    known != null -> word("seat.paidWithPrice", "price" to known)
                    else -> word("seat.paid")
                })
            }
        }
    }
}
