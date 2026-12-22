package works.nessie.chat

import org.json.JSONArray
import org.json.JSONObject

/** A synthetic bookkeeper, a restricted self assignment and two independent workspaces. */
internal class ExampleAccess(private val id: String) {
    private val own = "2a7f7c77-695c-4e99-a31e-a33c12775119"
    private val department = "a6155d5b-6e26-4976-8ea6-a13c97a2abb8"
    private var role: Any = "reader"
    private fun assignment(role: String) = JSONObject().put("roles", JSONArray().put(role)).put("departmentIds", JSONObject.NULL)
    private val payroll = mutableMapOf(id to assignment("manager"), own to assignment("setup"))

    fun answer(path: String, body: String?, data: JSONObject): String {
        val member = JSONObject().put("userId", id).put("displayName", "Robin Lane")
        val members = JSONArray().put(member)
        val change = body?.let { JSONObject(it) }
        if (change != null) require(change.getString("teamId") == data.getString("teamId"))
        if (path == "$FINANCE_API/access") {
            if (change != null) {
                require(change.getString("userId") == id && change.get("previous") == role)
                role = change.get("role")
            }
            member.put("role", role)
            data.remove("organizationId")
            data.put("roles", JSONArray(listOf("reader", "bookkeeper")))
        } else {
            require(path == "$FINANCE_API/access/payroll")
            if (change != null) {
                require(change.getString("organizationId") == data.getString("organizationId"))
                val target = change.getString("userId")
                val before = payroll.getValue(target)
                val previous = change.getJSONObject("previous")
                require(before.getJSONArray("roles").toString() == previous.getJSONArray("roles").toString())
                require(before.get("departmentIds").toString() == previous.get("departmentIds").toString())
                val next = change.getJSONObject("assignment")
                if (target == own) require(next.getJSONArray("roles").toString() in listOf("[]", "[\"setup\"]"))
                payroll[target] = next
            }
            member.put("assignment", payroll.getValue(id))
            members.put(JSONObject().put("userId", own).put("displayName", JSONObject.NULL)
                .put("selfAssignable", JSONArray().put("setup")).put("assignment", payroll.getValue(own)))
            data.put("available", JSONArray(listOf("manager", "approver", "setup", "accountant")))
                .put("departments", JSONArray().put(JSONObject().put("id", department).put("name", "Operations")))
        }
        return JSONObject().put("data", data.put("members", members)).toString()
    }
}
