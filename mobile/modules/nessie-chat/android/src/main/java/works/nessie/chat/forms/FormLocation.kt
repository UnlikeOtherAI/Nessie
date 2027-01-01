package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalUriHandler
import java.util.Locale
import org.json.JSONObject

/** Roughly where a message or a signup came from, and its IP address; nothing its form did not record. */
@Composable
internal fun FormLocation(session: PageSession, row: JSONObject) {
    val address = row.text("ipAddress")
    if (address.isNotEmpty()) {
        PageNote(session.copy.text("ClientsForms", "location.ipValue", "address" to address))
    }
    val location = row.optJSONObject("location") ?: return
    val city = location.text("city")
    val country = location.text("country")
    val place = listOf(
        city,
        location.text("region").takeIf { it != city }.orEmpty(),
        if (country.isEmpty()) "" else Locale("", country).getDisplayCountry(session.copy.locale),
    ).filter(String::isNotEmpty).joinToString(", ")
    if (place.isEmpty()) {
        PageNote(formsCopy(session, "location.unknown"))
        return
    }
    PageNote(session.copy.text("ClientsForms", "location.known", "place" to place))
    // The credit the city database's licence asks for, beside a place from it.
    val uriHandler = LocalUriHandler.current
    PageButton("IP Geolocation by DB-IP") { runCatching { uriHandler.openUri("https://db-ip.com") } }
}
