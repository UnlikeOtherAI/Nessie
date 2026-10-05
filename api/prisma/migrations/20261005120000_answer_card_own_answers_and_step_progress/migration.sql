-- A choice on a card answered in the person's own words keeps those words
-- apart from the option values, so what somebody typed is never taken for an
-- option (docs/standards/agent-cards.md → "A question with listed answers").
ALTER TABLE agent_cards ADD COLUMN resolution_own_answers JSONB;

-- A to-do step's counts — done, of total, failed, and what is counted — are a
-- structural fact about the work, recorded beside its prose note.
ALTER TABLE agent_todo_steps ADD COLUMN progress JSONB;
