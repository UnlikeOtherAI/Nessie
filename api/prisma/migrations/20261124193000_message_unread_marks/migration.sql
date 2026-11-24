CREATE TABLE "message_unread_marks" (
  "member_id" UUID NOT NULL REFERENCES "channel_members"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "message_id" UUID NOT NULL REFERENCES "messages"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("member_id", "message_id")
);
CREATE INDEX "message_unread_marks_message_id_idx" ON "message_unread_marks"("message_id");
