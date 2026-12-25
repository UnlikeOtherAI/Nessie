package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject

/** A client is shown by name, never by record ID. The CRM is asked each time: Finance keeps no copy.
 * [version] is the record a person reviewed; a client that changed since then is not named for it. */
@Composable
internal fun financeClientName(
    session: PageSession, reference: JSONObject, known: String = "", version: String = "",
): String {
    var resolved by remember(reference.toString(), version) { mutableStateOf("") }
    LaunchedEffect(reference.toString(), version, known) {
        if (known.isNotEmpty() || !session.active()) return@LaunchedEffect
        resolved = try {
            val keys = reference.keys().asSequence().map { it to reference.getString(it) }.toList()
            val client = session.get(clientsQuery("$FINANCE_API/clients/resolve", *keys.toTypedArray()))
                .obj("client")
            val same = client.obj("reference").financeSame(reference) &&
                (version.isEmpty() || client.text("recordVersion") == version)
            if (same) client.text("displayName") else ""
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            ""
        }
    }
    return known.ifEmpty { resolved }.ifEmpty { session.finance("live.unnamedClient") }
}
