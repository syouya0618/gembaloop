-- Capture the selected plan master location at line creation only. Legacy/manual
-- text never gains a location ID through a name match or a later master lookup.
SET search_path = ih, pg_catalog;
ALTER TABLE count_lines ADD COLUMN ofl_location_id uuid;
CREATE FUNCTION ofl_guard_planned_line_location() RETURNS trigger
LANGUAGE plpgsql SET search_path = ih, pg_catalog AS $$
BEGIN
  IF in_maintenance() THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    -- The regular text editor has no authoritative ID input. Changing the
    -- label or item invalidates the evidence, even if the new text matches a master.
    NEW.ofl_location_id := CASE
      WHEN NEW.location IS NOT DISTINCT FROM OLD.location AND NEW.item_id IS NOT DISTINCT FROM OLD.item_id
      THEN OLD.ofl_location_id ELSE NULL END;
  ELSIF NEW.ofl_location_id IS NOT NULL AND
    (NEW.origin <> 'planned' OR NOT EXISTS (
      SELECT 1 FROM items AS i JOIN locations AS l ON l.id=i.location_id
        WHERE i.id=NEW.item_id AND i.location_id=NEW.ofl_location_id AND l.name=NEW.location
    )) THEN
    PERFORM raise_rule('invalid_change');
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER count_lines_ofl_location_trg BEFORE INSERT OR UPDATE ON count_lines
  FOR EACH ROW EXECUTE FUNCTION ofl_guard_planned_line_location();
ALTER TABLE export_records ADD COLUMN ofl_location_evidence jsonb;
ALTER TABLE export_records ADD CHECK (ofl_location_evidence IS NULL OR
  (kind='final' AND jsonb_typeof(ofl_location_evidence)='object'));
GRANT SELECT(ofl_location_evidence) ON export_records TO ih_ofl_reader;
