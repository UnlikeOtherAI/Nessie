package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun CompliancePortal(session: PageSession, address: String, current: () -> Boolean) {
    val uri = Uri.parse(address)
    if (uri.scheme != "https" || uri.host.isNullOrBlank() || uri.userInfo != null) return
    val urls = LocalUriHandler.current
    var failed by remember(address) { mutableStateOf(false) }
    NessieButton(session.compliance("actions.openPortal"), {
        if (current()) failed = runCatching { urls.openUri(address) }.isFailure
    })
    if (failed) NessieNotice(session.compliance("errors.fetchFailed"))
}

@Composable
internal fun ComplianceCatalogue(session: PageSession, current: () -> Boolean) {
    var country by remember { mutableStateOf("") }
    val expanded = remember { mutableStateMapOf<String, Boolean>() }
    FinanceRead(session, rememberActions(), { ComplianceRead.catalogue(session) }, failureKey = ::complianceFailure) { rows, valid ->
        val filtered = rows.filter { country.isEmpty() || it.text("countryCode") == country }
        val all = session.compliance("catalogue.allCountries", "count" to rows.size)
        var showing by remember { mutableStateOf(false) }
        val name = if (country.isEmpty()) null else filtered.firstOrNull()?.text("countryName")
        NessieSection {
            NessieDisclosure(session.finance("financeHelp.terms.filters"), showing, { showing = it }, detail = name) {
                NessieFormField(session.compliance("catalogue.countryFilter")) {
                    NessieSelect(all, country, { country = it; expanded[it] = true }, listOf(NessieOption("", all)) + rows.map {
                        NessieOption(it.text("countryCode"), it.text("countryName"))
                    })
                }
                NessieNotice(session.compliance("catalogue.showingCount", "count" to filtered.size))
            }
        }
        for (row in filtered) key(row.text("countryCode")) {
            val name = row.text("countryName") + " · " + row.text("currency")
            val code = row.text("countryCode")
            NessieSection {
                NessieDisclosure(name, expanded[code] == true, { expanded[code] = it }) {
                    NessieValueRow(session.compliance("fields.authority"), row.text("taxAuthority"))
                    ComplianceExports(session, row.rows("exports"))
                    CompliancePortals(session, row.rows("registers")) { current() && valid() }
                }
            }
        }
    }
}

@Composable
private fun ComplianceExports(session: PageSession, rows: List<JSONObject>) {
    NessieNotice(session.compliance("catalogue.exportsHeading"))
    for (row in rows) {
        NessieValueRow(row.text("title"), session.compliance("categories." + row.text("category")))
        val format = session.compliance("formats." + row.text("exportFormat"))
        val cadence = session.compliance("cadences." + row.text("cadence"))
        NessieValueRow(row.text("authority"), format + " · " + row.text("exportDialect"))
        NessieValueRow(cadence, row.text("dueRuleSummary"))
    }
}

@Composable
private fun CompliancePortals(session: PageSession, rows: List<JSONObject>, active: () -> Boolean) {
    NessieNotice(session.compliance("catalogue.registersHeading"))
    for (row in rows) {
        val kind = session.compliance("apiKinds." + row.text("apiKind"))
        val signals = row.optJSONArray("publishedSignals") ?: continue
        val names = (0 until signals.length()).joinToString(", ") { session.compliance("signals." + signals.optString(it)) }
        NessieValueRow(row.text("registerName"), kind)
        NessieNotice(row.text("lookupHelp"))
        NessieNotice(session.compliance("catalogue.signals", "signals" to names))
        CompliancePortal(session, row.text("portalUrlTemplate").replace("{id}", ""), active)
    }
}
