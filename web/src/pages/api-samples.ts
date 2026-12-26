// The request and response samples on the API page. They are code, not prose:
// they stay as written in every language.

export const bearerHeader = `Authorization: Bearer <token>`

export const successEnvelope = `{
  "data": { "id": "3f1c…", "label": "engineering" }
}`

export const errorEnvelope = `{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "A message needs content or at least one attachment",
    "field": "body",
    "details": { "formErrors": [], "fieldErrors": {} }
  }
}`

export const pageMeta = `{
  "data": [ … ],
  "meta": {
    "hasMore": true,
    "nextCursor": "2026-09-12T08:31:44.005Z|8b2f…",
    "prevCursor": null,
    "total": 134
  }
}`

export const signInRequest = `curl -sS https://api.example.com/api/auth/session \\
  --cookie-jar nessie.cookies \\
  -H 'Content-Type: application/json' \\
  -d '{"email":"ada@example.com","password":"…"}'`

export const signInResponse = `{
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9…",
    "me": {
      "user": {
        "id": "1d4e…",
        "email": "ada@example.com",
        "displayName": "Ada Lovelace",
        "roleIds": ["owner"],
        "superAdmin": false
      },
      "session": {
        "sessionId": "9c07…",
        "issuedAt": "2026-09-16T09:00:00.000Z",
        "expiresAt": "2026-09-16T09:30:00.000Z"
      },
      "context": {
        "organizationId": "5a81…",
        "projectId": "7b12…",
        "teamId": "2e60…",
        "channelId": null,
        "bootstrapMode": false
      },
      "auth": {
        "providerId": "local",
        "providerType": "local-bootstrap",
        "autoRedirectToSso": false
      }
    }
  }
}`

export const refreshRequest = `curl -sS -X POST https://api.example.com/api/auth/refresh \\
  --cookie nessie.cookies --cookie-jar nessie.cookies`

export const channelsRequest = `curl -sS https://api.example.com/api/v1/messaging/channels \\
  -H "Authorization: Bearer $TOKEN"`

export const channelsResponse = `{
  "data": [
    {
      "id": "8b2f…",
      "label": "engineering",
      "type": "standard",
      "visibility": "public",
      "projectId": "…",
      "projectName": "Platform",
      "teamId": "…",
      "defaultThreadId": "c41a…",
      "unreadCount": 3,
      "lastMessageAt": "2026-09-15T18:22:07.441Z",
      "viewerCanManage": true
    }
  ]
}`

export const postRequest = `curl -sS https://api.example.com/api/v1/messaging/threads/c41a…/messages \\
  -H "Authorization: Bearer $TOKEN" \\
  -H 'Content-Type: application/json' \\
  -H 'Idempotency-Key: 0f9c2d16-8f4a-4c1e-9a77-6b0d4f2e1a53' \\
  -d '{"content":"Deploying the migration now."}'`

export const postResponse = `{
  "data": {
    "message": {
      "id": "d70e…",
      "threadId": "c41a…",
      "role": "user",
      "content": "Deploying the migration now.",
      "createdAt": "2026-09-16T09:04:11.882Z"
    },
    "pendingAgentInvites": []
  }
}`

export const channelWebhookRequest = `curl -sS -X POST "$CHANNEL_WEBHOOK_URL" \\
  -H 'Content-Type: application/json' \\
  -H 'Idempotency-Key: build-1842' \\
  -d '{"title":"Build finished","text":"Build 1842 passed."}'`

export const triggerKeyRequest = `curl -sS -X POST https://api.nessie.works/api/triggers/webhook \\
  -H "Authorization: Bearer $TRIGGER_KEY" \\
  -H 'Content-Type: application/json' \\
  -H 'X-Nessie-Delivery-Id: order-5531' \\
  -d '{"order":"5531","status":"paid"}'`

export const triggerSignedRequest = `BODY='{"order":"5531","status":"paid"}'
SIGNATURE=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SIGNING_SECRET" -r | cut -d ' ' -f 1)
curl -sS -X POST "https://api.nessie.works/api/triggers/$TRIGGER_ID/webhook" \\
  -H 'Content-Type: application/json' \\
  -H "X-Nessie-Signature: sha256=$SIGNATURE" \\
  -d "$BODY"`

export const triggerAccepted = `{
  "data": {
    "accepted": true,
    "dedupeKey": "order-5531",
    "existing": false,
    "triggerId": "TRIGGER_ID"
  }
}`

export const eventRequest = `curl -sS -X POST https://api.nessie.works/api/v1/workflows/events \\
  -H "Authorization: Bearer $SESSION_TOKEN" \\
  -H 'Content-Type: application/json' \\
  -d '{"eventType":"shop.order_paid","payload":{"order":"5531"},"dedupeKey":"order-5531"}'`
