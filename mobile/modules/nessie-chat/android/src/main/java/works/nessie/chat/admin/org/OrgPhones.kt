package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import java.text.Collator
import java.util.Locale
import org.json.JSONObject
import works.nessie.ui.*

/** Phone numbers in words: places, owners, prices and refusals. */
internal object OrgPhones {
    const val BASE = "/api/v1/comms/sms-administration/"
    const val SUPPORT = "mailto:support@nessie.works"

    /** An operation that is still moving, or waits for somebody to move it on. */
    val moving = setOf("pending", "dispatching", "uncertain")
    private val number = Regex("^\\+[1-9][0-9]{6,14}$")

    fun country(session: AdminSession, code: String): String =
        Locale("", code).getDisplayCountry(session.page.copy.locale).ifEmpty { code }

    /** Every country by name. */
    fun countries(session: AdminSession): List<NessieOption<String>> {
        val names = Collator.getInstance(session.page.copy.locale)
        return Locale.getISOCountries().map { NessieOption(it, country(session, it)) }
            .sortedWith { a, b -> names.compare(a.title, b.title) }
    }

    fun status(session: AdminSession, status: String): String = session.adminText("sms.status.${status}")

    fun rental(session: AdminSession, type: String): String = session.adminText("sms.rentalType.${type}")

    private fun personOwner(session: AdminSession, number: JSONObject): String =
        number.text("personalOwnerName").ifEmpty { session.adminText("sms.memberUnavailable") }

    fun isPersonal(number: JSONObject): Boolean = number.text("personalOwnerSubject").isNotEmpty()

    fun assistant(session: AdminSession, number: JSONObject): String =
        session.adminText("sms.voicePersonalAssistantNamed", "name" to personOwner(session, number))

    fun owner(session: AdminSession, number: JSONObject): String =
        if (isPersonal(number)) session.adminText("sms.numberPersonalOwner", "name" to personOwner(session, number))
        else session.adminText("sms.numberTeamOwner")

    /** Who answers a number. */
    fun destination(session: AdminSession, number: JSONObject): String {
        val personal = isPersonal(number)
        if (!number.optBoolean("smsCapable")) {
            val agent = number.text("voiceAgentName")
            if (!number.optBoolean("voiceAllowed") || (!personal && agent.isEmpty())) {
                return session.adminText("sms.callsOff")
            }
            return agent.ifEmpty { assistant(session, number) }
        }
        val agent = number.text("agentName")
        return when {
            agent.isNotEmpty() -> agent
            !personal -> session.adminText("sms.clientsInbox")
            number.optBoolean("automaticReplies") -> assistant(session, number)
            else -> session.adminText("sms.numberChooseTextResponder")
        }
    }

    fun isListed(number: JSONObject): Boolean {
        val status = number.text("status")
        val operation = number.obj("operation")
        val ended = operation.text("state") in setOf("cancelled", "failed")
        return status != "released" && !(status == "unacquired" && operation.text("kind") == "acquire" && ended)
    }

    /** An application can be cancelled while no number holds it and nothing still runs on it. */
    fun isCancellable(application: JSONObject): Boolean =
        application.text("status") != "cancelled" && application.text("numberId").isEmpty() &&
            application.obj("operation").text("state") !in moving

    fun isEditable(application: JSONObject): Boolean = application.text("status") in setOf("draft", "rejected")

    fun money(session: AdminSession, quote: JSONObject, times: Int = 1): String {
        val amount = quote.text("amount")
        val whole = if (times == 1) null else amount.toBigDecimalOrNull()?.multiply(times.toBigDecimal())
        return OrgFormat.money(session, whole?.toPlainString() ?: amount, quote.text("currency"))
    }

    /** A refusal in Nessie's own words where it has them, with the server's code for a report. */
    fun message(session: AdminSession, error: Throwable): String {
        val code = error.orgCode
        val said = reason(session, error)
        return if (code.isEmpty()) said
            else said + "\n" + session.adminText("sms.errors.codeLabel", "code" to code)
    }

    fun reason(session: AdminSession, error: Throwable): String {
        val code = error.orgCode
        val named = if (code.isEmpty()) null
            else OrgWords.optional("sms.errors.$code", session.adminText("sms.errors.${code}"))
        return named ?: session.orgMessage(error, session.adminText("sms.errors.generic"))
    }

    /** The wizard, opened where an application stands. */
    fun wizard(country: String, application: String, step: String, operations: List<String> = emptyList()): String {
        val held = if (operations.isEmpty()) "" else "&operation=" + Uri.encode(operations.joinToString(","))
        return "/admin/phone-numbers/new?country=" + Uri.encode(country) + "&application=" +
            Uri.encode(application) + "&step=" + step + held
    }

    fun isNumber(text: String): Boolean = number.matches(text)

    /** Everybody in the selected team, page by page. */
    suspend fun roster(session: AdminSession, status: String): List<JSONObject> {
        val people = mutableListOf<JSONObject>()
        val cursors = mutableSetOf<String>()
        var cursor = ""
        repeat(50) {
            val next = if (cursor.isEmpty()) "" else "&cursor=" + Uri.encode(cursor)
            val page = session.envelope("/api/v1/identity/team/members?status=$status&limit=100$next")
            people += page.obj("data").rows("items")
            if (!page.obj("meta").optBoolean("hasMore")) return people
            cursor = page.obj("meta").text("nextCursor")
            if (cursor.isEmpty() || !cursors.add(cursor)) throw PageFailure("ROSTER_INCOMPLETE")
        }
        throw PageFailure("ROSTER_INCOMPLETE")
    }

    fun name(person: JSONObject): String = person.text("displayName").ifEmpty { person.text("uoaSub") }
}

private val providerSettings = listOf("TWILIO_ACCOUNT_SID", "TWILIO_API_KEY_SID", "TWILIO_API_KEY_SECRET",
    "TWILIO_AUTH_TOKEN", "NESSIE_SMS_PUBLIC_ORIGIN")

/** Mounts [content] only on a server that has the phone number provider, and says what is missing otherwise. */
@Composable
internal fun OrgPhonesConfigured(session: AdminSession, team: Boolean, content: @Composable () -> Unit) = OrgLoaded(
    session, OrgPhones.BASE + "status", session.adminText("sms.loadFailed"),
) { answer, _ ->
    when {
        answer.obj("data").optBoolean("configured") -> content()
        team -> NessieEmptyState(session.adminText("sms.notConfigured.team"), icon = NessieIconName.Phone)
        session.viewer.superAdmin -> {
            NessieEmptyState(session.adminText("sms.notConfigured.title"),
                message = session.adminText("sms.notConfigured.body"), icon = NessieIconName.Phone)
            NessieSection(title = session.adminText("sms.notConfigured.settingsLabel"),
                footer = session.adminText("sms.notConfigured.guide", "path" to "docs/deployment/configuration.md")) {
                NessieListRow(session.adminText("sms.notConfigured.settingsLead"), titleLines = 4)
                for (name in providerSettings) key(name) { NessieListRow(name) }
            }
        }
        else -> NessieEmptyState(session.adminText("sms.notConfigured.client"), icon = NessieIconName.Phone)
    }
}

@Composable
internal fun OrgNumberRow(session: AdminSession, number: JSONObject, destination: String, onClick: () -> Unit) {
    val raw = number.text("number")
    val name = number.text("name")
    val facts = listOfNotNull(raw.takeIf { it != name }, OrgPhones.owner(session, number), destination)
    NessieListRow(name, subtitle = facts.joinToString(" · "), meta = OrgPhones.status(session, number.text("status")),
        leading = NessieRowLeading.Icon(NessieIconName.Phone), accessory = NessieRowAccessory.Chevron,
        subtitleLines = 3, onClick = onClick)
}
