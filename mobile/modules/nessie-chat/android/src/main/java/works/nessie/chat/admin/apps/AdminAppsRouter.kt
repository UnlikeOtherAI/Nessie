package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import works.nessie.ui.NessieSpinner

/** Domain A4: Apps, Integrations, Company Connections & Email Addresses. */
@Composable
internal fun AdminAppsRouter(session: AdminSession) {
    key(session.route.pathname) {
        when (val section = session.route.section) {
            is AdminSection.Apps -> AppsCataloguePage(session)
            is AdminSection.App -> AppDetailPage(session, section.slug)
            is AdminSection.Integration -> IntegrationDetailPage(session, section.slug)
            is AdminSection.SettingsConnectApp -> ConnectAppPage(session, section.slug)
            is AdminSection.Connections -> CompanyConnectionsPage(session)
            is AdminSection.CompanyAccount ->
                ConnectedAccountPage(session, section.id, ConnectedAccountSurface.Company)
            is AdminSection.EmailAddresses -> EmailAddressesPage(session)
            is AdminSection.NewEmail -> NewEmailPage(session)
            is AdminSection.EmailAccount -> ConnectedAccountPage(session, section.id, ConnectedAccountSurface.Email)
            else -> AdminScreen(session.page, session.adminText("apps.catalogue.title")) { NessieSpinner() }
        }
    }
}
