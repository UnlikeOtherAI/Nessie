package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val NEW_STEPS = listOf("repository", "permission", "people", "ready")
private val REPOSITORY = Regex("""^(https?://|ssh://|git@)\S+""")

/** `https://git.example.com/team/payments.git` → `Payments`. */
private fun projectName(repository: String): String =
    repository.removeSuffix(".git").split('/', ':').lastOrNull { it.isNotEmpty() }.orEmpty()
        .replace('-', ' ').replace('_', ' ').replaceFirstChar { it.uppercase() }

/**
 * Starting a security project as the four things a person decides: where the code is, that the organisation
 * may test it, what the project is called, and who may open it.
 */
@Composable
internal fun DeepTestNewProject(
    session: PageSession, organisation: String, created: () -> Unit, close: () -> Unit,
) {
    val actions = rememberActions()
    var step by remember { mutableStateOf("repository") }
    var host by remember { mutableStateOf("git") }
    var address by remember { mutableStateOf("") }
    var token by remember { mutableStateOf("") }
    var branch by remember { mutableStateOf("main") }
    var allowed by remember { mutableStateOf(false) }
    var name by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var createdId by remember { mutableStateOf("") }
    val colleagues = readPage("deep-people", actions.version) { session.deepColleagues() }
    val repository = address.trim()
    // Only another Git server can be named here: a connected GitHub or GitLab account is set up under Admin.
    val repositoryReady = host == "git" && REPOSITORY.containsMatchIn(repository) && token.isNotBlank() &&
        branch.isNotBlank()

    Column(verticalArrangement = Arrangement.spacedBy(NessieSpace.s16)) {
        NessiePageMargin {
            val now = NEW_STEPS.indexOf(step)
            NessieStepList(
                NEW_STEPS.mapIndexed { index, each ->
                    NessieStep(
                        session.deep("new.steps.$each"),
                        when {
                            index < now -> NessieStepState.Done
                            index == now -> NessieStepState.Current
                            else -> NessieStepState.Pending
                        },
                    )
                },
            )
        }
        when (step) {
            "repository" -> {
                NessiePageHeader(
                    session.deep("new.repository.title"), subtitle = session.deep("new.repository.text"),
                )
                NessieSection(title = session.deep("new.repository.host")) {
                    listOf("github", "gitlab", "git").forEach { each ->
                        NessieChoiceRow(
                            session.deep("host.$each"), isSelected = host == each,
                            onClick = {
                                host = each
                                allowed = false
                            },
                            detail = session.deep("new.repository.${each}Text"),
                        )
                    }
                }
                if (host == "git") {
                    NewProjectField(session, "address", "addressHelp", address) { address = it }
                    NewProjectField(session, "token", "tokenHelp", token, secure = true) { token = it }
                    NewProjectField(session, "branch", null, branch) { branch = it }
                } else {
                    NessiePageMargin {
                        NessieNotice(
                            session.deep(
                                "new.repository.notConnected", "host" to session.deep("host.$host"),
                                "other" to session.deep("host.git"),
                            ),
                        ) {
                            NessieButton(
                                session.proj(
                                    "setupDoorway.action",
                                    "place" to session.proj("shell.navigation.admin") + " › " +
                                        session.proj("adminNav.adminNavigation.groups.connections"),
                                ),
                                onClick = {
                                    close()
                                    session.open("/admin/apps")
                                },
                                size = NessieButtonSize.Compact,
                            )
                        }
                    }
                }
                NessiePageMargin {
                    NessieButton(
                        session.deep("continue"),
                        onClick = {
                            if (name.isEmpty()) name = projectName(repository)
                            step = "permission"
                        },
                        variant = NessieButtonVariant.Primary, fullWidth = true, enabled = repositoryReady,
                    )
                }
            }
            "permission" -> {
                val named = "organisation" to organisation
                NessiePageHeader(
                    session.deep("new.permission.title", named),
                    subtitle = session.deep("new.permission.text", named),
                )
                NessieSection {
                    NessieListRow(
                        repository, subtitle = projDetails(session.deep("host.$host"), branch),
                        leading = NessieRowLeading.Icon(NessieIconName.Code),
                    )
                    NessieChoiceRow(
                        session.deep("new.permission.declare", named, "repository" to repository),
                        isSelected = allowed, onClick = { allowed = !allowed }, kind = NessieChoiceKind.Multiple,
                    )
                }
                NessiePageMargin { NessieNotice(session.deep("new.permission.records")) }
                NessiePageMargin {
                    NessieButton(
                        session.deep("continue"), onClick = { step = "people" },
                        variant = NessieButtonVariant.Primary, fullWidth = true, enabled = allowed,
                    )
                }
                NessiePageMargin {
                    NessieButton(
                        session.deep("back"), onClick = { step = "repository" },
                        variant = NessieButtonVariant.Plain, fullWidth = true,
                    )
                }
            }
            "people" -> {
                NessiePageHeader(session.deep("new.people.title"), subtitle = session.deep("new.people.text"))
                NessiePageMargin {
                    NessieFormField(session.deep("new.people.name"), isRequired = true) {
                        NessieTextField(name, { name = it }, session.deep("new.people.name"), maxLength = 120)
                    }
                }
                val people = colleagues.value.orEmpty()
                if (people.isNotEmpty()) {
                    NessieSection(title = session.deep("new.people.people")) {
                        people.forEach { person ->
                            NessieChoiceRow(
                                person.text("displayName"), isSelected = person.id in chosen,
                                onClick = {
                                    chosen = if (person.id in chosen) chosen - person.id else chosen + person.id
                                },
                                kind = NessieChoiceKind.Multiple,
                            )
                        }
                    }
                }
                NessiePageMargin { NessieNotice(session.deep("new.people.note")) }
                NessiePageMargin { NessieNotice(session.deep("new.people.starts")) }
                actions.error?.let { NessiePageMargin { NessieNotice(it, tone = NessieTone.Danger) } }
                NessiePageMargin {
                    NessieButton(
                        session.deep("new.people.create"),
                        onClick = {
                            actions.submitRecovering("deep-create", { error ->
                                Log.i("NessieProjects", "A security project was not made", error)
                                session.deep("new.people.failed")
                            }) {
                                val made = session.post(
                                    "$DEEP_TEST/projects",
                                    JSONObject().put("name", name.trim()).put("host", host)
                                        .put("repository", repository).put("branch", branch.trim())
                                        .put("token", token.trim()).put("userIds", JSONArray(chosen.toList())),
                                )
                                // The token is not kept a moment longer than the request needed it.
                                token = ""
                                createdId = made.text("projectId")
                                step = "ready"
                                created()
                            }
                        },
                        variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = actions.busy != null,
                        enabled = name.isNotBlank(),
                    )
                }
                NessiePageMargin {
                    NessieButton(
                        session.deep("back"), onClick = { step = "permission" },
                        variant = NessieButtonVariant.Plain, fullWidth = true,
                    )
                }
            }
            else -> {
                NessiePageHeader(
                    session.deep("new.ready.title", "name" to name), subtitle = session.deep("new.ready.text"),
                )
                NessiePageMargin {
                    NessieNotice(
                        if (chosen.isEmpty()) session.deep("new.ready.onlyYou")
                        else session.projCount("deepTest.new.ready.people", chosen.size),
                    )
                }
                NessiePageMargin {
                    NessieButton(
                        session.deep("new.ready.open"),
                        onClick = {
                            close()
                            session.open("/projects/security/${segment(createdId)}")
                        },
                        variant = NessieButtonVariant.Primary, fullWidth = true,
                    )
                }
                NessiePageMargin {
                    NessieButton(
                        session.deep("new.ready.close"), onClick = close, variant = NessieButtonVariant.Plain,
                        fullWidth = true,
                    )
                }
            }
        }
    }
}

@Composable
private fun NewProjectField(
    session: PageSession, key: String, help: String?, value: String, secure: Boolean = false,
    change: (String) -> Unit,
) {
    val label = session.deep("new.repository.$key")
    if (secure) SecretOnScreen(value.isNotEmpty())
    NessiePageMargin {
        NessieFormField(label, isRequired = true, help = help?.let { session.deep("new.repository.$it") }) {
            NessieTextField(value, change, label, isSecure = secure)
        }
    }
}
