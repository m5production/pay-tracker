-- Repair members whose start stage was soft-deleted before reassignment existed.
-- Each orphaned reference moves to the stage that covers the old start date
-- (the stage period merges into the following stage when a stage is deleted).
DO $$
DECLARE
  member_row RECORD;
  replacement UUID;
BEGIN
  FOR member_row IN
    SELECT cm.id, cm.collection_id, cm.start_stage_id, s.start_date AS old_start_date
    FROM collection_members cm
    JOIN stages s ON s.id = cm.start_stage_id
    WHERE cm.start_stage_id IS NOT NULL
      AND s.deleted_at IS NOT NULL
  LOOP
    SELECT st.id INTO replacement
    FROM stages st
    WHERE st.collection_id = member_row.collection_id
      AND st.deleted_at IS NULL
      AND st.end_date >= member_row.old_start_date
    ORDER BY st.sequence ASC
    LIMIT 1;

    IF replacement IS NULL THEN
      SELECT st.id INTO replacement
      FROM stages st
      WHERE st.collection_id = member_row.collection_id
        AND st.deleted_at IS NULL
      ORDER BY st.sequence ASC
      LIMIT 1;
    END IF;

    UPDATE collection_members
    SET start_stage_id = replacement
    WHERE id = member_row.id;

    INSERT INTO audit_events (actor_type, event_type, object_type, object_id, collection_id, before, after)
    VALUES (
      'system',
      'collection.member_start_stage_changed',
      'member',
      member_row.id,
      member_row.collection_id,
      jsonb_build_object('startStageId', member_row.start_stage_id),
      jsonb_build_object('startStageId', replacement)
    );
  END LOOP;
END $$;
