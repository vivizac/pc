SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';
DO $$
DECLARE affected integer;
BEGIN
  IF (SELECT count(*) FROM private.olli_growth_observation_policy) <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one growth observation policy row';
  END IF;
  UPDATE private.olli_growth_observation_policy
     SET activated_on = DATE '2026-12-13'
   WHERE singleton AND activated_on IS NULL;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one inactive policy row, updated %', affected;
  END IF;
END;
$$;
