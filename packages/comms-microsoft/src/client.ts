import {
  assertGraphPageUrl,
  encodeForm,
  MICROSOFT_GRAPH_BASE,
  MICROSOFT_TOKEN_URL,
  requestJson,
  requestResponse,
  type FetchLike,
} from './http.js'
import {
  MicrosoftApiError,
  MicrosoftReauthorizationRequiredError,
} from './errors.js'

export type MicrosoftTokenResponse = {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  scope?: string
  id_token?: string
}

export type MicrosoftGraphUser = {
  id?: string
  displayName?: string
  mail?: string | null
  userPrincipalName?: string
}

export type MicrosoftMailFolder = {
  id?: string
  displayName?: string
  wellKnownName?: string
  childFolderCount?: number
}

export type MicrosoftWellKnownMailFolder = 'inbox' | 'drafts' | 'sentitems' | 'archive' | 'deleteditems' | 'junkemail'

export type MicrosoftRecipient = {
  emailAddress?: { address?: string; name?: string }
}

export type MicrosoftMessage = {
  id?: string
  conversationId?: string
  subject?: string
  bodyPreview?: string
  body?: { contentType?: string; content?: string }
  from?: MicrosoftRecipient
  toRecipients?: MicrosoftRecipient[]
  ccRecipients?: MicrosoftRecipient[]
  bccRecipients?: MicrosoftRecipient[]
  receivedDateTime?: string
  sentDateTime?: string
  lastModifiedDateTime?: string
  internetMessageId?: string
  parentFolderId?: string
  isDraft?: boolean
  '@removed'?: { reason?: string }
}

export type MicrosoftDeltaPage = {
  value?: MicrosoftMessage[]
  '@odata.nextLink'?: string
  '@odata.deltaLink'?: string
}

type MicrosoftFoldersPage = {
  value?: MicrosoftMailFolder[]
  '@odata.nextLink'?: string
}

const bearer = (accessToken: string): Record<string, string> => ({
  authorization: `Bearer ${accessToken}`,
})

const graphQuery = (path: string, values: Record<string, string>): string => {
  const query = new URLSearchParams(values)
  return `${path}?${query.toString()}`
}

const messageSelect = [
  'id',
  'conversationId',
  'subject',
  'bodyPreview',
  'body',
  'from',
  'toRecipients',
  'ccRecipients',
  'bccRecipients',
  'receivedDateTime',
  'sentDateTime',
  'lastModifiedDateTime',
  'internetMessageId',
  'parentFolderId',
].join(',')

/** Fixed-host OAuth/Graph client. It shapes requests but never logs payloads. */
export class MicrosoftGraphClient {
  private readonly fetchImpl: FetchLike

  private readonly clientId: string

  private readonly clientSecret?: string

  constructor(input: {
    fetch: FetchLike
    clientId: string
    clientSecret?: string
  }) {
    this.fetchImpl = input.fetch
    this.clientId = input.clientId
    this.clientSecret = input.clientSecret
  }

  private form(fields: Record<string, string>): {
    method: string
    headers: Record<string, string>
    body: string
  } {
    return {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: encodeForm(fields),
    }
  }

  async exchangeCode(input: {
    code: string
    redirectUri: string
    codeVerifier: string
  }): Promise<MicrosoftTokenResponse> {
    const fields: Record<string, string> = {
      client_id: this.clientId,
      code: input.code,
      code_verifier: input.codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: input.redirectUri,
    }
    if (this.clientSecret) fields.client_secret = this.clientSecret
    try {
      const { body } = await requestJson(
        this.fetchImpl,
        'token.exchange',
        MICROSOFT_TOKEN_URL,
        this.form(fields),
      )
      return body as MicrosoftTokenResponse
    } catch (error) {
      if (isRejectedGrant(error)) {
        throw new MicrosoftReauthorizationRequiredError(error.code)
      }
      throw error
    }
  }

  async refresh(refreshToken: string): Promise<MicrosoftTokenResponse> {
    const fields: Record<string, string> = {
      client_id: this.clientId,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }
    if (this.clientSecret) fields.client_secret = this.clientSecret
    try {
      const { body } = await requestJson(
        this.fetchImpl,
        'token.refresh',
        MICROSOFT_TOKEN_URL,
        this.form(fields),
      )
      return body as MicrosoftTokenResponse
    } catch (error) {
      if (isRejectedGrant(error)) {
        throw new MicrosoftReauthorizationRequiredError(error.code)
      }
      throw error
    }
  }

  async getMe(accessToken: string): Promise<MicrosoftGraphUser> {
    const { body } = await requestJson(
      this.fetchImpl,
      'me.get',
      graphQuery(`${MICROSOFT_GRAPH_BASE}/me`, {
        '$select': 'id,displayName,mail,userPrincipalName',
      }),
      { headers: bearer(accessToken) },
    )
    return body as MicrosoftGraphUser
  }

  async wellKnownFolderId(
    accessToken: string,
    name: MicrosoftWellKnownMailFolder,
    signal?: AbortSignal,
  ): Promise<string> {
    const { body } = await requestJson(this.fetchImpl, 'mailFolders.known',
      `${MICROSOFT_GRAPH_BASE}/me/mailFolders/${name}?$select=id`, {
        headers: bearer(accessToken),
        ...(signal ? { signal } : {}),
      })
    const id = (body as MicrosoftMailFolder).id
    if (!id) throw new Error('Graph returned no known folder identity')
    return id
  }

  async mailRequest<T>(accessToken: string, operation: string, url: string, init: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
    body?: unknown
    headers?: Record<string, string>
    signal?: AbortSignal
    notFoundOk?: boolean
  } = {}): Promise<T> {
    const { body } = await requestJson(this.fetchImpl, operation, assertGraphPageUrl(url), {
      headers: {
        ...init.headers,
        ...bearer(accessToken),
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      method: init.method,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      ...(init.signal ? { signal: init.signal } : {}),
      emptyOk: true,
      notFoundOk: init.notFoundOk,
    })
    return body as T
  }

  async mailAttachmentBytes(
    accessToken: string,
    url: string,
    maxBytes: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array | undefined> {
    const response = await requestResponse(this.fetchImpl, 'attachments.value', assertGraphPageUrl(url), {
      headers: { ...bearer(accessToken), Prefer: 'IdType="ImmutableId"' },
      ...(signal ? { signal } : {}),
    })
    return response.bytes?.(maxBytes)
  }

  async uploadMailAttachmentRange(uploadUrl: string, content: Buffer, offset: number, total: number): Promise<void> {
    let url: URL
    try {
      url = new URL(uploadUrl)
    } catch {
      throw new Error('[comms-microsoft] Graph returned an invalid attachment upload URL')
    }
    if (url.origin !== 'https://outlook.office.com' || url.username || url.password || url.hash) {
      throw new Error('[comms-microsoft] Graph returned an unsafe attachment upload URL')
    }
    const response = await requestResponse(this.fetchImpl, 'attachments.uploadRange', url.toString(), {
      method: 'PUT',
      headers: {
        'content-type': 'application/octet-stream',
        'content-length': String(content.length),
        'content-range': `bytes ${offset}-${offset + content.length - 1}/${total}`,
      },
      body: Uint8Array.from(content).buffer,
    }).catch((error: unknown) => {
      if (error instanceof MicrosoftApiError) throw error
      // The pre-authenticated URL may be part of a transport exception.
      throw new Error('[comms-microsoft] attachment upload request failed')
    })
    const last = offset + content.length === total
    if (last ? response.status !== 201 : response.status !== 200) {
      throw new Error('[comms-microsoft] Graph returned an unexpected attachment upload status')
    }
    if (!last) {
      const receipt = await response.json() as { nextExpectedRanges?: string[] }
      if (receipt.nextExpectedRanges?.[0]?.split('-')[0] !== String(offset + content.length)) {
        throw new Error('[comms-microsoft] Graph returned an unexpected attachment upload range')
      }
    }
  }

  async listMailFolders(
    accessToken: string,
    pageUrl?: string,
    parentFolderId?: string,
  ): Promise<MicrosoftFoldersPage> {
    const url = pageUrl
      ? assertGraphPageUrl(pageUrl)
      : graphQuery(parentFolderId
          ? `${MICROSOFT_GRAPH_BASE}/me/mailFolders/${encodeURIComponent(parentFolderId)}/childFolders`
          : `${MICROSOFT_GRAPH_BASE}/me/mailFolders`, {
          '$select': 'id,displayName,childFolderCount',
          '$top': '100',
          includeHiddenFolders: 'false',
        })
    const { body } = await requestJson(
      this.fetchImpl,
      'mailFolders.list',
      url,
      { headers: bearer(accessToken) },
    )
    return body as MicrosoftFoldersPage
  }

  /** Shared bounded discovery for settings and native delta reconciliation. */
  async listAllMailFolders(accessToken: string): Promise<MicrosoftMailFolder[]> {
    const folders: MicrosoftMailFolder[] = []
    const parents: Array<string | undefined> = [undefined]
    const seen = new Set<string>()
    for (let parentIndex = 0; parentIndex < parents.length; parentIndex += 1) {
      let pageUrl: string | undefined
      for (let pageCount = 0; pageCount < 20; pageCount += 1) {
        const page = await this.listMailFolders(accessToken, pageUrl, parents[parentIndex])
        for (const folder of page.value ?? []) {
          if (!folder.id || seen.has(folder.id)) continue
          seen.add(folder.id)
          if (seen.size > 2000) throw new Error('[comms-microsoft] Too many mail folders')
          folders.push(folder)
          if ((folder.childFolderCount ?? 0) > 0) parents.push(folder.id)
        }
        pageUrl = page['@odata.nextLink']
        if (!pageUrl) break
      }
      if (pageUrl) throw new Error('[comms-microsoft] Graph returned too many mail-folder pages')
    }
    return folders
  }

  async excludedMailFolderIds(accessToken: string): Promise<string[]> {
    return Promise.all((['junkemail', 'deleteditems', 'sentitems'] as const).map((name) =>
      this.wellKnownFolderId(accessToken, name)))
  }

  async readMailAutomationPlacement(
    accessToken: string, id: string,
  ): Promise<import('@nessie/comms-connect').MailAutomationPlacement | null> {
    const { status, body } = await requestJson(this.fetchImpl, 'messages.placement',
      `${MICROSOFT_GRAPH_BASE}/me/messages/${encodeURIComponent(id)}?$select=id,parentFolderId`,
      { headers: bearer(accessToken), goneOk: true, notFoundOk: true })
    if (status === 404 || status === 410) return null
    const message = body as MicrosoftMessage
    if (message.id !== id || !message.parentFolderId) return null
    const [excluded, inboxFolderId] = await Promise.all([
      this.excludedMailFolderIds(accessToken), this.wellKnownFolderId(accessToken, 'inbox'),
    ])
    const automationExcluded = excluded.includes(message.parentFolderId)
    return { folderIds: [message.parentFolderId], inboxFolderId, automationExcluded,
      excludedFolderIds: automationExcluded ? [message.parentFolderId] : [] }
  }

  async getFolderDelta(
    accessToken: string,
    input: { folderId?: string; pageUrl?: string; pageSize: number; arrivalSince?: string },
  ): Promise<MicrosoftDeltaPage | null> {
    const url = input.pageUrl
      ? assertGraphPageUrl(input.pageUrl)
      : graphQuery(
          `${MICROSOFT_GRAPH_BASE}/me/mailFolders/${encodeURIComponent(input.folderId ?? '')}`
            + '/messages/delta',
          { '$select': messageSelect, '$top': String(input.pageSize),
            ...(input.arrivalSince ? { '$filter': `receivedDateTime ge ${input.arrivalSince}` } : {}) },
        )
    const { status, body } = await requestJson(
      this.fetchImpl,
      'messages.delta',
      url,
      {
        // Never import provider HTML: the `Prefer` header makes Graph return
        // the body itself as plain text, not merely a different presentation.
        headers: {
          ...bearer(accessToken),
          Prefer: 'outlook.body-content-type="text"',
        },
        goneOk: true,
      },
    )
    if (status === 410) return null
    const page = body as MicrosoftDeltaPage
    return {
      ...page,
      ...(page['@odata.nextLink']
        ? { '@odata.nextLink': assertGraphPageUrl(page['@odata.nextLink']) }
        : {}),
      ...(page['@odata.deltaLink']
        ? { '@odata.deltaLink': assertGraphPageUrl(page['@odata.deltaLink']) }
        : {}),
    }
  }
}

const isRejectedGrant = (error: unknown): error is MicrosoftApiError =>
  error instanceof MicrosoftApiError
  && error.status === 400
  && (error.code === 'invalid_grant' || error.code === 'interaction_required')
