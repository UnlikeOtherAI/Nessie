package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.key

/** Domain A3: Agent Store, Site Agents & Agent Templates. */
@Composable
internal fun AdminStoreRouter(session: AdminSession) {
    CompositionLocalProvider(LocalTranscriptPictures provides rememberPictures(session.page)) {
        key(session.route.pathname) {
            when (val section = session.route.section) {
                is AdminSection.AgentStore -> AgentStoreScreen(session)
                is AdminSection.StoreListing -> StoreListingScreen(session, section.slug)
                is AdminSection.StoreReview -> StoreReviewScreen(session)
                is AdminSection.StoreSubmission -> StoreSubmissionScreen(session, section.versionId)
                is AdminSection.SiteAgents -> SiteAgentsScreen(session)
                is AdminSection.NewSiteAgent -> NewSiteAgentScreen(session)
                is AdminSection.SiteAgent -> SiteAgentScreen(session, section.id)
                is AdminSection.Templates -> AgentTemplatesScreen(session)
                is AdminSection.Template -> AgentTemplateScreen(session, section.key)
                is AdminSection.NewTemplateMember -> AgentTemplateMemberScreen(session, section.key, null)
                is AdminSection.TemplateMember ->
                    AgentTemplateMemberScreen(session, section.key, section.memberId)
                else -> Unit
            }
        }
    }
}
