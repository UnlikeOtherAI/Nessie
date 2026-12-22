package works.nessie.chat

import androidx.compose.runtime.Composable
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

internal suspend fun PageSession.customerCreation(
    binding: JSONObject, selected: JSONObject, origin: JSONObject,
): CustomerCreation? {
    val fields = mapOf("authorityBindingId" to binding.text("authorityBindingId"),
        "nativeObjectId" to selected.text("nativeObjectId"), "role" to selected.text("role"))
    val value = get(clientsQuery("$FINANCE_API/clients/create-admission", fields))
    val provenance = value.obj("provenance")
    require(active() && value.obj("binding").financeSame(binding) && value.text("principalId") == route.user &&
        listOf("role", "nativeObjectId", "objectType", "schemaVersion").all { value.text(it) == selected.text(it) } &&
        financeId(value.text("nativeObjectId")) && value.getLong("nativeSchemaVersion").toString() == origin.text("catalogSchemaVersion") &&
        listOf("authorityVersion", "catalogSchemaVersion").all { provenance.text(it) == origin.text(it) })
    return if (value.text("create") in listOf("allowed", "approval_required")) CustomerCreation(value) else null
}

internal class CustomerCreation(private val admission: JSONObject) {
    private val binding = admission.obj("binding")
    private val role = admission.text("role")
    private val objectId = admission.text("nativeObjectId")

    @Composable
    fun Form(session: PageSession, query: String, close: () -> Unit, done: (CustomerRow?) -> Unit) {
        val actions = rememberActions()
        val scope = ClientsRecordScope("objects", "deepcrm", session.route.team, objectId)
        NessieSheet(session.draftText("createClient"), true, close, size = NessieSheetSize.Large) {
            actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            RecordEditor(session, actions, scope, null, initialName = query, expectedAuthority = admission,
                draftContext = session.uri.path + "/" + role) { id, savedObject ->
                if (session.active()) {
                    val candidate = try { resolve(session, id, savedObject) }
                        catch (cancelled: CancellationException) { throw cancelled } catch (_: Exception) { null }
                    if (session.active()) done(candidate)
                }
            }
        }
    }

    private suspend fun resolve(session: PageSession, record: String, savedObject: String): CustomerRow? {
        if (objectId != savedObject || !CustomerLink.valid(record)) return null
        val target = CustomerLink(mapOf("organizationId" to session.route.organization, "teamId" to session.route.team,
            "provider" to "deepcrm", "authorityBindingId" to binding.text("authorityBindingId"),
            "nativeObjectId" to objectId, "nativeRecordId" to record))
        val result = CustomerRead(session, target, role, "", null, null).load()
        val row = result.rows.singleOrNull() ?: return null
        if (row.data.text("role") != role || !binding.financeSame(result.source?.obj("binding")) ||
            listOf("authorityVersion", "catalogSchemaVersion").any {
                row.origin.text(it) != admission.obj("provenance").text(it)
            }) return null
        return row
    }
}
