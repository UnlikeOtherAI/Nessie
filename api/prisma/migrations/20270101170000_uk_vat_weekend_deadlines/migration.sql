-- Only the old UK quarter seeds that were actually rolled forward. Never
-- replace register dates, manual changes, different periods or filing history.
WITH candidates AS (
  SELECT o.id, o.due_date, o.reminder_days_before,
    COALESCE(tz.name, 'UTC') AS zone,
    CASE WHEN o.period_key ~ '^(20[0-9]{2})-Q[1-4]$'
      THEN make_date(left(o.period_key, 4)::int, right(o.period_key, 1)::int * 3, 1)
    END AS final_month
  FROM finance_compliance_obligations o
  JOIN finance_entities e ON e.id = o.entity_id AND e.country_code = 'GB'
  LEFT JOIN pg_timezone_names tz ON tz.name = e.reporting_timezone
  WHERE o.obligation_code = 'gb_vat_mtd' AND o.source = 'statutory_seed'
    AND o.adjusted_by IS NULL AND o.status IN ('upcoming', 'due_soon', 'overdue')
    AND o.due_date = o.statutory_due_date AND o.submitted_at IS NULL
), fixes AS (
  SELECT c.*, (final_month + interval '2 months')::date + 6 AS due
  FROM candidates c
)
UPDATE finance_compliance_obligations o
SET due_date = to_char(f.due, 'YYYY-MM-DD'),
    statutory_due_date = to_char(f.due, 'YYYY-MM-DD'),
    status = CASE WHEN f.due < (now() AT TIME ZONE f.zone)::date THEN 'overdue'
                  WHEN f.due <= (now() AT TIME ZONE f.zone)::date + 30 THEN 'due_soon'
                  ELSE 'upcoming' END,
    next_reminder_at = (
      SELECT min(moment) FROM (
        SELECT ((f.due - (d::text)::int) + time '09:00') AT TIME ZONE f.zone AS moment
        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(f.reminder_days_before) = 'array'
          THEN f.reminder_days_before ELSE '[30,14,7,3,1]'::jsonb END) AS offsets(d)
        WHERE d::text ~ '^[0-9]{1,3}$' AND d <= '365'::jsonb
      ) reminders WHERE moment > now()
    ),
    updated_at = now()
FROM fixes f
WHERE o.id = f.id AND o.due_date = f.due_date AND o.adjusted_by IS NULL
  AND o.source = 'statutory_seed' AND o.status IN ('upcoming', 'due_soon', 'overdue')
  AND o.period_end = to_char(f.final_month + interval '1 month - 1 day', 'YYYY-MM-DD')
  AND o.period_start = to_char(f.final_month - interval '2 months', 'YYYY-MM-DD')
  AND extract(isodow FROM f.due) IN (6, 7)
  AND f.due_date = to_char(f.due + (8 - extract(isodow FROM f.due)::int), 'YYYY-MM-DD');
