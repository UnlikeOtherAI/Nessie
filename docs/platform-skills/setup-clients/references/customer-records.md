# Choose customer records

Open **Admin → Client tools → Customer records** (`/comms/crm-settings`).
The Clients Dashboard's **Use Nessie records** and **Connect HubSpot** actions
are additional doorways. The page applies to the currently selected team;
an owner or admin for that team chooses its CRM.

## Nessie records

Choose **Nessie records** and press **Save**, or use the Dashboard's
**Use Nessie records** action when offered. Standard setup needs no custom
field names. The organisation and team must already be linked to
UnlikeOtherAI, and the instance must have DeepCRM configured.

Only use **Record field names** when the team has a deliberate custom schema.
Choose actual DeepCRM keys: the standard customer object and display-name
attribute are `person` and `name`; email and phone attributes are optional.
An error on a key needs its correction, not a guessed new schema.

After saving, confirm the page says the records are in use, then open
**Clients → Contacts → Customer records**. People use their own sign-in;
agents use the requesting person's authority. The save enables team agent
access and discovers DeepCRM's current tool groups and guides. **Advanced → Access**
on each agent's page controls its granted operations. A run's `deep-crm` capability
in `tool_catalog` shows only the operations it can use; use those operations
for record work when available.

## HubSpot

Choose **HubSpot**. The page asks for a private app token for a portal dedicated
to this team. Have the person enter it in the page's masked field and confirm
the dedicated-portal checkbox before **Save**. The page's help directs them to
HubSpot **Settings → Integrations → Private apps**, with contacts and companies
scopes. Never ask for the token in chat.

Check the saved portal and team before opening records. A rejected token needs
the named permission or token repair. A portal mismatch must be resolved with
the team's original portal; it is not an invitation to bind another one.

## Repair without duplicating records

If the team's current CRM already has linked customers, the page can refuse
switching providers. Explain that changing the record authority needs an
intentional migration; do not create another local copy or relink customers
under a different portal as a workaround.

Instance setup errors need the operator, expired sign-in needs reauthentication,
and team-access refusal needs the responsible owner or admin. Use the exact
inline error to choose the next step. HubSpot/DeepCRM synchronization settings
are a separate super-admin-only doorway under **Your settings**, not a normal
step in choosing the team's records.
