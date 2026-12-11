-- A structured reference inside content, projected in its source's own write
-- (docs/plans/2026-12-09-nessie-ontology/step3-related-sweep.md): today, a
-- message that presents a ticket. A projection, never an authority: every read
-- admits the live source, the far end and the viewer again, and no content is
-- copied here.
--
-- The primary key is the uniqueness key, so a replay of the same source cannot
-- duplicate a row. Each write of a source replaces that source's rows with the
-- ones its current version names. The ends are polymorphic and carry no foreign
-- keys; a trigger below removes a message's rows with the message.
--
-- No team column: a message has no team of its own (its room's project does),
-- so a stored team would be a second copy that a project move leaves stale.
-- Every read asks the team of the live source and the live far end.
CREATE TABLE public.entity_links (
    organization_id uuid NOT NULL,
    link_type text NOT NULL,
    to_kind text NOT NULL,
    to_id uuid NOT NULL,
    source_kind text NOT NULL,
    source_id uuid NOT NULL,
    recorded_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT entity_links_pkey PRIMARY KEY (source_kind, source_id, link_type, to_kind, to_id),
    CONSTRAINT entity_links_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON UPDATE CASCADE ON DELETE CASCADE
);

-- The reverse read, from the thing a message presents back to the messages.
CREATE INDEX entity_links_to_idx
    ON public.entity_links USING btree (organization_id, to_kind, to_id, link_type);

-- Deletion is deletion: a deleted or tombstoned message takes its rows with it,
-- whichever door removed it (a person, an agent, a room's removal, a cascade).
CREATE FUNCTION public.remove_message_entity_links() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  DELETE FROM entity_links WHERE source_kind = 'message' AND source_id = OLD.id;
  RETURN NULL;
END;
$$;

CREATE TRIGGER messages_entity_links_removed
    AFTER DELETE ON public.messages
    FOR EACH ROW EXECUTE FUNCTION public.remove_message_entity_links();

CREATE TRIGGER messages_entity_links_tombstoned
    AFTER UPDATE OF deleted_at ON public.messages
    FOR EACH ROW WHEN ((old.deleted_at IS NULL AND new.deleted_at IS NOT NULL))
    EXECUTE FUNCTION public.remove_message_entity_links();

-- Where the backfill of existing presentations stands: one row, written in the
-- transaction that projected its batch, so a worker that stops midway resumes
-- from what is recorded rather than from the start.
CREATE TABLE public.entity_link_backfill_states (
    id text NOT NULL,
    cursor uuid,
    examined integer DEFAULT 0 NOT NULL,
    projected integer DEFAULT 0 NOT NULL,
    passes integer DEFAULT 0 NOT NULL,
    updated_at timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    CONSTRAINT entity_link_backfill_states_pkey PRIMARY KEY (id)
);
