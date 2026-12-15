export const EMAIL_BODY_MEDIA_GUIDANCE = ' Write the email body in Markdown. Use ![description](/api/attachments/<id>) '
  + 'for a picture you can read (add #play to the address for a video still), '
  + '[![description](/api/attachments/<id>)](<address>) for a picture that opens an address, '
  + 'and [title](/documents/<spaceId>/<pageId>) alone in its paragraph for a document card.'

export const EMAIL_REVIEW_MEDIA_GUIDANCE = EMAIL_BODY_MEDIA_GUIDANCE
  + ' The reviewer’s Send shares an unshared document if they can share it.'

export const EMAIL_SEND_MEDIA_GUIDANCE = EMAIL_BODY_MEDIA_GUIDANCE
  + ' An unshared document stops the send. Prepare it for the Outbox or ask a person to share it in Documents.'
