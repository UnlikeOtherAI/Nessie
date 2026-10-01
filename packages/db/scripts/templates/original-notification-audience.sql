-- A Team authority does not grant another person's private notification rows.
-- Ordinary producers use the recipient's independently admitted content frame;
-- AUTH221 retains the distinct author through the same commit.
CREATE POLICY original_notification_audience ON public.user_alerts AS RESTRICTIVE
 FOR SELECT TO nessie_runtime USING(security.verified_scope()->>'principalKind'='user'
  AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY original_notification_audience_update ON public.user_alerts AS RESTRICTIVE
 FOR UPDATE TO nessie_runtime USING(security.verified_scope()->>'principalKind'='user'
  AND user_id::text=security.verified_scope()->>'principalId')
 WITH CHECK(security.verified_scope()->>'principalKind'='user'
  AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY original_notification_audience_delete ON public.user_alerts AS RESTRICTIVE
 FOR DELETE TO nessie_runtime USING(security.verified_scope()->>'principalKind'='user'
  AND user_id::text=security.verified_scope()->>'principalId');
CREATE POLICY original_notification_outbox_audience ON public.realtime_events AS RESTRICTIVE
 FOR ALL TO nessie_runtime USING(recipient_user_id IS NULL OR
  (security.verified_scope()->>'principalKind'='user'
   AND recipient_user_id::text=security.verified_scope()->>'principalId'))
 WITH CHECK(recipient_user_id IS NULL OR
  (security.verified_scope()->>'principalKind'='user'
   AND recipient_user_id::text=security.verified_scope()->>'principalId'));
SELECT security.record_table_contracts('public',ARRAY['user_alerts','realtime_events']);
