-- A submission keeps the list its form filled when it was sent. The team may point the form at another list
-- before the CRM record is written or the marketing link is pressed, and both still mean the first one.
ALTER TABLE contact_form_submissions ADD COLUMN list_id uuid;

UPDATE contact_form_submissions AS submission SET list_id = form.list_id
  FROM contact_forms AS form WHERE form.id = submission.form_id;

ALTER TABLE contact_form_submissions ADD CONSTRAINT contact_form_submissions_list_id_fkey
  FOREIGN KEY (list_id) REFERENCES comms_contact_lists(id) ON UPDATE CASCADE ON DELETE SET NULL;

-- Written by the database, so a replica of the previous release, still serving during a deploy, records it too.
CREATE FUNCTION contact_form_submission_list() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  SELECT list_id INTO NEW.list_id FROM contact_forms WHERE id = NEW.form_id;
  RETURN NEW;
END $$;

CREATE TRIGGER contact_form_submission_list BEFORE INSERT ON contact_form_submissions
  FOR EACH ROW EXECUTE FUNCTION contact_form_submission_list();
