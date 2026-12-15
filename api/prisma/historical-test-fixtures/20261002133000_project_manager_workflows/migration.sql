-- Instructions remain instructions; remove the retired scheduler/machine gates.
UPDATE agent_triggers
SET config = (config - 'limits' - 'quietWakeMinutes' - 'waitingMachineHours')
  || jsonb_build_object(
    'onAssignment', COALESCE(config->'onAssignment', 'false'::jsonb),
    'typeIds', COALESCE(config->'typeIds', '[]'::jsonb),
    'instructions', jsonb_build_object('general', COALESCE(NULLIF(concat_ws(E'\n\n',
      NULLIF(config->'instructions'->>'general', ''),
      CASE WHEN config->'instructions'->>'onPickup' IS NOT NULL
        THEN 'When work starts: ' || (config->'instructions'->>'onPickup') END,
      CASE WHEN config->'instructions'->>'onTicketChanged' IS NOT NULL
        THEN 'When the ticket changes: ' || (config->'instructions'->>'onTicketChanged') END,
      CASE WHEN config->'instructions'->>'onSessionTurnEnded' IS NOT NULL
        THEN 'After a coding session responds: ' || (config->'instructions'->>'onSessionTurnEnded') END,
      CASE WHEN config->'instructions'->>'onReminder' IS NOT NULL
        THEN 'When checking back: ' || (config->'instructions'->>'onReminder') END,
      CASE WHEN config->'instructions'->>'onQueued' IS NOT NULL
        THEN 'When resources are unavailable: ' || (config->'instructions'->>'onQueued') END,
      CASE WHEN jsonb_typeof(config->'quietWakeMinutes') = 'number'
        THEN 'When waiting without a pending reminder, use check_back_in after '
          || (config->>'quietWakeMinutes') || ' minutes to review progress.' END
    ), ''), 'Read the ticket as the task brief and follow your agent instructions.'))
  ), updated_at = now()
WHERE type = 'ticket_changed';

-- Keep historical policy references and session namespaces for audit and
-- teardown. They no longer grant access or stop work; Computers does that.
UPDATE executor_standing_policies
SET status = 'ended', ended_at = COALESCE(ended_at, now()), ended_reason = 'replaced', suspended_reason = NULL, updated_at = now()
WHERE status <> 'ended';
