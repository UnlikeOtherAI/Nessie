package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private val NEW_STEPS = listOf("repository", "permission", "people", "ready")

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
    // A security project's code is never public, so its token is always asked for.
    val form = remember { RepositoryForm(saved = null, security = true) }
    var runsOn by remember { mutableStateOf("external") }
    val inference = readInference(session)
    var name by remember { mutableStateOf("") }
    var chosen by remember { mutableStateOf(emptySet<String>()) }
    var createdId by remember { mutableStateOf("") }
    // False when the project exists but its first review could not be started.
    var reviewStarted by remember { mutableStateOf(true) }
    // The review is on the project page even though it did not start, so it is run again from there.
    var reviewRecorded by remember { mutableStateOf(false) }
    val colleagues = readPage("deep-people", actions.version) { session.deepColleagues() }
    val repository = form.value.address.trim()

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
                RepositoryFields(session, form)
                NessiePageMargin {
                    NessieButton(
                        session.deep("continue"),
                        onClick = {
                            if (name.isEmpty()) name = projectName(repository)
                            step = "permission"
                        },
                        variant = NessieButtonVariant.Primary, fullWidth = true, enabled = form.check.complete,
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
                        repository,
                        subtitle = projDetails(session.deep("host.${form.value.host}"), form.value.branch.trim()),
                        leading = NessieRowLeading.Icon(NessieIconName.Code),
                    )
                    NessieChoiceRow(
                        session.deep("new.permission.declare", named, "repository" to repository),
                        isSelected = form.allowed, onClick = { form.allowed = !form.allowed },
                        kind = NessieChoiceKind.Multiple,
                    )
                }
                NessiePageMargin { NessieNotice(session.deep("new.permission.records")) }
                NessiePageMargin {
                    NessieButton(
                        session.deep("continue"), onClick = { step = "people" },
                        variant = NessieButtonVariant.Primary, fullWidth = true, enabled = form.allowed,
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
                InferenceChoice(session, inference, runsOn, enabled = actions.busy == null) { runsOn = it }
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
                                    form.body().put("name", name.trim()).put("inference", runsOn)
                                        .put("userIds", JSONArray(chosen.toList())),
                                )
                                // The token is not kept a moment longer than the request needed it.
                                form.forgetToken()
                                createdId = made.text("projectId")
                                reviewStarted = made.optBoolean("reviewStarted")
                                reviewRecorded = !made.isNull("investigationId")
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
                    session.deep("new.ready.title", "name" to name),
                    subtitle = session.deep(
                        when {
                            reviewStarted -> "new.ready.text"
                            reviewRecorded -> "new.ready.notStartedAgain"
                            else -> "new.ready.notStarted"
                        },
                    ),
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
