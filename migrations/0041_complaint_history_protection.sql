-- 0041: messages, notes and history of a complaint are append-only, including
-- for the table owner the Worker connects as. Two things stay possible:
-- deleting the whole complaint (account deletion), and forgetting who acted
-- when that account's row is removed.
CREATE FUNCTION forbid_complaint_history_change() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM complaints WHERE id = OLD.complaint_id) THEN
      RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.actor_id IS NULL AND to_jsonb(NEW) - 'actor_id' = to_jsonb(OLD) - 'actor_id' THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$;
CREATE TRIGGER complaint_events_append_only BEFORE UPDATE OR DELETE ON complaint_events FOR EACH ROW EXECUTE FUNCTION forbid_complaint_history_change();
CREATE TRIGGER complaint_messages_append_only BEFORE UPDATE OR DELETE ON complaint_messages FOR EACH ROW EXECUTE FUNCTION forbid_complaint_history_change();
CREATE TRIGGER complaint_notes_append_only BEFORE UPDATE OR DELETE ON complaint_notes FOR EACH ROW EXECUTE FUNCTION forbid_complaint_history_change();

-- The reference and the owner never change.
CREATE FUNCTION keep_complaint_identity() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id <> OLD.id OR NEW.reference <> OLD.reference OR NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'A complaint keeps its reference and owner';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER complaints_keep_identity BEFORE UPDATE ON complaints FOR EACH ROW EXECUTE FUNCTION keep_complaint_identity();
