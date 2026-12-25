package works.nessie.chat

import androidx.compose.runtime.*
import java.util.Date
import org.json.JSONObject
import works.nessie.ui.*

/** What a number can be used for, among the numbers on offer. [use] is the one chosen, or the widest. */
internal class OrgPhoneChoice private constructor(
    val use: String?, val uses: List<String>, val numbers: List<JSONObject>,
) {
    companion object {
        fun of(offered: List<JSONObject>, wished: String? = null): OrgPhoneChoice {
            val kinds = offered.map { kindOf(it) }
            val present = listOf("callsAndTexts", "voiceTextsOnly", "voiceOnly").filter { it in kinds }
            val chosen = wished?.takeIf { it in present } ?: present.firstOrNull()
            return OrgPhoneChoice(chosen, present, offered.filter { chosen != null && kindOf(it) == chosen })
        }

        private fun kindOf(number: JSONObject): String {
            val calls = number.optBoolean("voice")
            return when {
                number.optBoolean("sms") -> if (calls) "callsAndTexts" else "voiceTextsOnly"
                calls -> "voiceOnly"
                else -> ""
            }
        }
    }
}

/**
 * Calls, texts or both. A single use on offer is stated rather than asked. [unconfirmed]: some number did
 * not say whether it takes calls.
 */
@Composable
internal fun OrgPhoneUse(
    session: AdminSession, choice: OrgPhoneChoice, unconfirmed: Boolean, choose: (String) -> Unit,
) {
    val use = choice.use ?: return
    if (choice.uses.size == 1) OrgNote(when (use) {
        "callsAndTexts" -> session.adminText("sms.numbersSupportCallsAndTexts")
        "voiceOnly" -> session.adminText("sms.numbersSupportCalls")
        else -> if (unconfirmed) session.adminText("sms.callsUnconfirmed")
            else session.adminText("sms.numbersSupportTexts")
    }) else OrgSelect(session.adminText("sms.numberUse"), use, choice.uses.map {
        NessieOption(it, when (it) {
            "callsAndTexts" -> session.adminText("sms.callsAndTexts")
            "voiceOnly" -> session.adminText("sms.voiceOnly")
            else -> if (unconfirmed) session.adminText("sms.texts") else session.adminText("sms.voiceTextsOnly")
        })
    }, onChange = choose)
}

/** Opens the search for a country. */
@Composable
internal fun OrgPhoneCountryRow(
    session: AdminSession, countries: List<String>, country: String, applicant: JSONObject?,
    choose: (String) -> Unit,
) {
    var picking by remember { mutableStateOf(false) }
    val title = session.adminText("sms.chooseCountry")
    NessieSection(footer = session.adminText("sms.countryExplanation") + "\n" + session.adminText("sms.help.wizard")) {
        NessieListRow(title, subtitle = if (country.isEmpty()) session.adminText("sms.selectCountry")
            else OrgPhones.country(session, country), leading = NessieRowLeading.Icon(NessieIconName.Globe),
            accessory = NessieRowAccessory.Chevron, onClick = { picking = true })
    }
    if (picking) NessieSheet(title, true, { picking = false }, size = NessieSheetSize.Large) {
        OrgPhoneCountries(session, countries, country, applicant) {
            picking = false
            if (it != country) choose(it)
        }
    }
}

/** Which business applies. `new` starts one. */
@Composable
internal fun OrgBusinessSelect(
    session: AdminSession, businesses: List<JSONObject>, chosen: String, choose: (String) -> Unit,
) = NessieSection {
    val known = businesses.map { row ->
        val place = row.text("country")
        NessieOption(row.id, row.text("name"),
            detail = if (place.isEmpty()) null else OrgPhones.country(session, place))
    }
    OrgPickRow(session, session.adminText("sms.legalBusiness"), chosen,
        known + NessieOption("new", session.adminText("sms.createNewBusiness"), icon = NessieIconName.Plus),
        empty = session.adminText("sms.selectBusiness"), choose = choose)
}

@Composable
internal fun OrgPhoneBusiness(
    session: AdminSession, businesses: List<JSONObject>, held: String, busy: Boolean, back: () -> Unit,
    next: (String) -> Unit,
) {
    var chosen by remember { mutableStateOf(held) }
    OrgBusinessSelect(session, businesses, chosen) { chosen = it }
    OrgButton(session.adminText("sms.next"), primary = true, loading = busy, enabled = chosen.isNotEmpty()) {
        next(chosen)
    }
    OrgButton(session.adminText("sms.back"), enabled = !busy, onClick = back)
}

/** What a country asks of the business for one kind of number, and Next when it can be applied for. */
@Composable
internal fun OrgPhoneEligibility(
    session: AdminSession, country: String, type: String, applicant: JSONObject?, approval: JSONObject?,
    busy: Boolean, next: () -> Unit,
) = OrgLoaded(
    session, OrgPhones.BASE + "countries/" + segment(country) + "?numberType=" + type,
    session.adminText("sms.loadFailed"),
) { answer, _ ->
    val rules = answer.obj("data")
    val status = eligibility(rules, approval)
    val source = rules.text("source")
    NessieSection(title = session.adminText("sms.requirements")) {
        NessieListRow(OrgPhones.status(session, status),
            subtitle = addressRule(session, country, applicant, rules.text("addressPolicy"), status),
            subtitleLines = 4)
        for (row in rules.rows("requirements").filter { it.text("type") == "document" }) key(row.text("key")) {
            NessieListRow(OrgPhoneForm.document(session, row), subtitle = row.text("hint").ifEmpty { null },
                leading = NessieRowLeading.Icon(NessieIconName.File), subtitleLines = 4)
        }
        if (source.isNotEmpty()) NessieListRow(session.adminText("sms.countryRequirements"),
            leading = NessieRowLeading.Icon(NessieIconName.ExternalLink), accessory = NessieRowAccessory.Chevron,
            onClick = { session.openExternal(source) })
    }
    val closed = rules.text("state") in setOf("unknown", "unavailable")
    OrgButton(session.adminText("sms.next"), primary = true, enabled = !busy && !closed, onClick = next)
}

private fun eligibility(rules: JSONObject, approval: JSONObject?): String {
    if (approval == null) return rules.text("state")
    val status = approval.text("status")
    val until = parseTime(approval.text("validUntil"))
    return if (status == "approved" && until != null && !until.after(Date())) "expired" else status
}

/** Whether the business's address fits this country's rule. */
private fun addressRule(
    session: AdminSession, country: String, applicant: JSONObject?, policy: String, status: String,
): String? {
    val own = applicant?.text("country").orEmpty()
    val named = "country" to OrgPhones.country(session, country)
    return when (policy) {
        "domestic" -> {
            val home = own == country || applicant?.rows("addresses").orEmpty()
                .any { it.text("state") == "ready" && it.text("country") == country }
            if (own.isEmpty() || home) session.adminText("sms.domesticAddressRule", named)
            else session.adminText("sms.needDomesticAddress", named)
        }
        "worldwide" -> if (own.isEmpty()) session.adminText("sms.worldwideBusinessAddress")
            else session.adminText("sms.addressCountryAccepted", "country" to OrgPhones.country(session, own))
        "locality" -> session.adminText("sms.areaAddressRequired")
        else -> if (status == "approved") null else session.adminText("sms.unknownAddressRule")
    }
}
