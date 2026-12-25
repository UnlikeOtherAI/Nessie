package works.nessie.chat

import kotlinx.coroutines.CancellationException
import org.json.JSONObject

internal const val CUSTOMER_ROOT = "/finance/live/clients"

internal class CustomerLink(val reference: Map<String, String>) {
    val id get() = reference.getValue("nativeRecordId")
    private fun parts(vararg keys: String) = keys.joinToString("/") { segment(reference.getValue(it)) }
    val financePath get() = CUSTOMER_ROOT + "/" +
        parts("provider", "teamId", "authorityBindingId", "nativeObjectId", "nativeRecordId")
    val crm get() = "/comms/records/" + parts("provider", "teamId", "nativeObjectId", "nativeRecordId")
    val drafts get() = clientsQuery("/finance/live/drafts", reference.filterKeys {
        it in listOf("authorityBindingId", "nativeObjectId", "nativeRecordId")
    })
    fun inventory(kind: String) = clientsQuery("/finance/live/" + kind + "s",
        "client" to JSONObject(reference.toSortedMap()).toString())

    companion object {
        fun valid(value: String) = value.length in 1..200 && value != "." && value != ".." &&
            value.none { it.isISOControl() }

        fun detail(session: PageSession): CustomerLink? {
            val parts = session.uri.pathSegments
            if (parts.size == 3) return null
            require(parts.size == 8 && parts[3] == "deepcrm" && financeId(parts[4]) && financeId(parts[5]) &&
                valid(parts[6]) && valid(parts[7]))
            return CustomerLink(mapOf("provider" to parts[3], "teamId" to parts[4],
                "organizationId" to session.route.organization, "authorityBindingId" to parts[5],
                "nativeObjectId" to parts[6], "nativeRecordId" to parts[7]))
        }
    }
}

internal fun JSONObject.visibleFinanceContacts(): List<Pair<String, String>> {
    val redacted = getJSONArray("redactedKeys")
    val hidden = (0 until redacted.length()).map { redacted.getString(it) }.toSet()
    return rows("contactFields").filter {
        it.text("type") in listOf("email", "phone") && it.text("key") !in hidden && it.text("label").isNotEmpty()
    }.map { it.text("label") to recordFieldDisplay(it.opt("value")) }.filter { it.second.isNotEmpty() }
}

internal data class CustomerRow(val link: CustomerLink, val name: String, val fields: List<Pair<String, String>>,
    val data: JSONObject, val origin: JSONObject)
internal data class CustomerList(
    val rows: List<CustomerRow> = emptyList(), val cursor: String = "", val source: JSONObject? = null,
    val state: String = "", val configure: Boolean = false, val creation: CustomerCreation? = null,
)

private const val DIRECTORY = "$FINANCE_API/clients"

internal class CustomerRead(
    private val session: PageSession, private val target: CustomerLink?, private val role: String,
    private val query: String, private val cursor: String?, private val source: JSONObject?,
    private val offerCreation: Boolean = false,
) {
    suspend fun load(): CustomerList {
        if (target != null && target.reference["teamId"] != session.route.team) return CustomerList(state = "invalid_route")
        val result = try {
            read()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: PageFailure) {
            CustomerList(state = error.details?.text("state").orEmpty().ifEmpty {
                if (error.code == "HTTP_403") "denied" else "unavailable"
            })
        } catch (_: IllegalArgumentException) { CustomerList(state = "source_changed") }
        if (result.state !in listOf("", "unconfigured", "unsupported", "denied", "unavailable", "schema_mismatch",
                "binding_changed", "not_found", "source_changed", "invalid_cursor", "invalid_route"))
            return CustomerList(state = "unavailable")
        if (result.state !in listOf("unconfigured", "unsupported", "schema_mismatch")) return result
        val configure = try {
            session.get("/api/v1/comms/crm-authorities").rows("teams").any {
                it.id == session.route.team && it.optBoolean("canConfigure")
            }
        } catch (cancelled: CancellationException) { throw cancelled } catch (_: Exception) { false }
        return result.copy(configure = configure)
    }

    private suspend fun read(): CustomerList {
        val caps = session.get("$DIRECTORY/capabilities")
        if (caps.text("state") != "ready") return CustomerList(state = caps.getString("state"))
        val binding = caps.getJSONObject("binding")
        val origin = caps.getJSONObject("provenance")
        require(binding.text("provider") == "deepcrm" && binding.text("organizationId") == session.route.organization &&
            binding.text("teamId") == session.route.team && valid(origin) &&
            listOf("authorityBindingId", "namespaceId", "authorityId").all { financeId(binding.text(it)) })
        val id = binding.text("authorityBindingId")
        if (target != null && target.reference["authorityBindingId"] != id) return CustomerList(state = "binding_changed")
        val selected = caps.rows("roles").singleOrNull {
            if (target == null) it.text("role") == role else it.text("nativeObjectId") == target.reference["nativeObjectId"]
        } ?: return CustomerList(state = "unsupported")
        if (selected.text("state") != "ready") return CustomerList(state = selected.getString("state"))
        require(selected.text("role") in listOf("business", "person") && selected.text("schemaVersion").isNotEmpty())
        val fence = JSONObject().put("binding", binding).put("roles", caps.getJSONArray("roles"))
            .put("authorityVersion", origin.text("authorityVersion")).put("catalogSchemaVersion", origin.text("catalogSchemaVersion"))
        require(source == null || fence.financeSame(source))
        val fields = target?.reference ?: mapOf("role" to role, "authorityBindingId" to id, "query" to query,
            "limit" to "25", "cursor" to cursor)
        val data = session.get(clientsQuery(if (target == null) DIRECTORY else "$DIRECTORY/resolve", fields))
        val provenance = data.getJSONObject("provenance")
        require(binding.financeSame(data.obj("binding")) && valid(provenance) &&
            listOf("authorityVersion", "catalogSchemaVersion").all { origin.text(it) == provenance.text(it) })
        val rows = if (target == null) data.rows("records").also { require(it.size == data.getJSONArray("records").length()) }
            else listOf(data.getJSONObject("client"))
        require(rows.size <= 25)
        val records = rows.map { parse(it, binding, selected, provenance) }
        require(records.map { it.link.id }.distinct().size == records.size)
        val creation = if (!offerCreation || target != null) null else try {
            session.customerCreation(binding, selected, origin)
        } catch (cancelled: CancellationException) { throw cancelled } catch (_: Exception) { null }
        return CustomerList(records, data.text("nextCursor"), fence, creation = creation)
    }

    private fun valid(value: JSONObject) = value.text("source") == "deepcrm" &&
        value.text("visibility") == "current_viewer" && value.text("financialRecords") == "unavailable" &&
        value.text("authorityVersion").isNotEmpty() && value.text("catalogSchemaVersion").isNotEmpty()

    private fun parse(row: JSONObject, binding: JSONObject, selected: JSONObject, origin: JSONObject): CustomerRow {
        val ref = row.getJSONObject("reference")
        val keys = listOf("provider", "organizationId", "teamId", "authorityBindingId", "nativeObjectId", "nativeRecordId")
        val reference = keys.associateWith { ref.text(it) }
        require(ref.financeSame(JSONObject(reference)) && keys.take(4).all { binding.text(it) == reference[it] } &&
            keys.takeLast(2).all { CustomerLink.valid(ref.text(it)) } && (target == null || target.reference == reference) &&
            ref.text("nativeObjectId") == selected.text("nativeObjectId") && row.text("role") == selected.text("role") &&
            row.text("schemaVersion") == selected.text("schemaVersion") && row.optJSONArray("contactFields") != null)
        return CustomerRow(CustomerLink(reference), row.text("displayName"), row.visibleFinanceContacts(), row, origin)
    }
}
