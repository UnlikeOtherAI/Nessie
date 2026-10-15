-- Different ASCII base labels can render the same numbered local part.
-- Keep every stable subject assignment; report historical conflicts rather
-- than changing anybody's routing identity.
CREATE UNIQUE INDEX "pa_mail_assignment_rendered_local_part_key"
ON "personal_assistant_mail_assignments" (
  "organization_id",
  ("base_label" || CASE WHEN "collision" = 1 THEN '' ELSE '.' || "collision"::text END || '.pa')
);
