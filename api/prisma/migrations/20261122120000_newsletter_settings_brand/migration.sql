-- What a team's newsletters carry of the team itself: the industry its stock pictures come from, its own
-- pictures by stock place, and its pages elsewhere. An empty object reads as no choice made yet.
ALTER TABLE newsletter_settings ADD COLUMN brand JSONB NOT NULL DEFAULT '{}';
