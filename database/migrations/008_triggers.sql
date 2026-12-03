-- 008_triggers.sql
-- T1-T9 from Architecture.md §6. The audit log is written entirely by the
-- database, so no application client can skip it.

-- Shared logger for T1/T2/T3. TG_ARGV[0] = entity_type, TG_ARGV[1] = id column.
CREATE FUNCTION fn_log_status_change() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_entity_id INTEGER;
    v_old       VARCHAR(20);
    v_new       VARCHAR(20);
    v_actor     INTEGER;
BEGIN
    IF TG_OP = 'INSERT' THEN
        v_entity_id := (to_jsonb(NEW) ->> TG_ARGV[1])::INTEGER;
        v_old := NULL;
        v_new := NEW.status;
    ELSE
        IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
            RETURN NEW;                       -- status not actually changed
        END IF;
        v_entity_id := (to_jsonb(NEW) ->> TG_ARGV[1])::INTEGER;
        v_old := OLD.status;
        v_new := NEW.status;
    END IF;

    v_actor := NULLIF(current_setting('app.current_user_id', true), '')::INTEGER;
    INSERT INTO status_log (entity_type, entity_id, old_status, new_status, changed_by)
    VALUES (TG_ARGV[0], v_entity_id, v_old, v_new, v_actor);
    RETURN NEW;
END;
$$;

-- T4 (BR8): polymorphic reference must resolve to a real row.
CREATE FUNCTION fn_validate_log_entity() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_exists BOOLEAN;
BEGIN
    IF NEW.entity_type = 'incident' THEN
        SELECT EXISTS (SELECT 1 FROM incident i WHERE i.incident_id = NEW.entity_id) INTO v_exists;
    ELSIF NEW.entity_type = 'ambulance' THEN
        SELECT EXISTS (SELECT 1 FROM ambulance a WHERE a.ambulance_id = NEW.entity_id) INTO v_exists;
    ELSIF NEW.entity_type = 'assignment' THEN
        SELECT EXISTS (SELECT 1 FROM assignment a WHERE a.assignment_id = NEW.entity_id) INTO v_exists;
    ELSE
        v_exists := FALSE;
    END IF;
    IF NOT v_exists THEN
        RAISE EXCEPTION 'status_log entity %/% does not exist', NEW.entity_type, NEW.entity_id
            USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
END;
$$;

-- T5: append-only audit log.
CREATE FUNCTION fn_status_log_immutable() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    RAISE EXCEPTION 'status_log is append-only' USING ERRCODE = 'SR005';
END;
$$;

-- T6 (BR9): keep zone_neighbour symmetric.
CREATE FUNCTION fn_zone_neighbour_symmetry() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        INSERT INTO zone_neighbour AS zn (zone_id, neighbour_zone_id)
        VALUES (NEW.neighbour_zone_id, NEW.zone_id)
        ON CONFLICT DO NOTHING;               -- ends recursion cleanly
        RETURN NEW;
    END IF;
    DELETE FROM zone_neighbour zn
    WHERE zn.zone_id = OLD.neighbour_zone_id AND zn.neighbour_zone_id = OLD.zone_id;
    RETURN OLD;
END;
$$;

-- T7 (BR14): allowed assignment transitions and automatic timestamp stamping.
CREATE FUNCTION fn_assignment_guard() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF OLD.status IS NOT DISTINCT FROM NEW.status THEN
        RETURN NEW;
    END IF;

    IF NOT (
        (OLD.status = 'dispatched'   AND NEW.status IN ('on_scene','cancelled'))
     OR (OLD.status = 'on_scene'     AND NEW.status IN ('transporting','cancelled'))
     OR (OLD.status = 'transporting' AND NEW.status IN ('arrived','cancelled'))
     OR (OLD.status = 'arrived'      AND NEW.status IN ('completed','cancelled'))
    ) THEN
        RAISE EXCEPTION 'Invalid assignment transition % -> %', OLD.status, NEW.status
            USING ERRCODE = 'SR003';
    END IF;

    CASE NEW.status
        WHEN 'on_scene'     THEN NEW.on_scene_at     := now();
        WHEN 'transporting' THEN NEW.transporting_at := now();
        WHEN 'arrived'      THEN NEW.arrived_at      := now();
        WHEN 'completed'    THEN NEW.released_at     := COALESCE(NEW.released_at, now());
        WHEN 'cancelled'    THEN NEW.released_at     := COALESCE(NEW.released_at, now());
        ELSE NULL;
    END CASE;
    RETURN NEW;
END;
$$;

-- T8 (D9): derive zone from the point when the dispatcher gives none.
CREATE FUNCTION fn_incident_set_zone() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_zone_id INTEGER;
BEGIN
    IF NEW.zone_id IS NULL THEN
        SELECT z.zone_id INTO v_zone_id
        FROM zone z
        WHERE ST_Covers(z.boundary, NEW.location)
        ORDER BY z.zone_id
        LIMIT 1;
        IF v_zone_id IS NULL THEN
            RAISE EXCEPTION 'No zone contains the incident location' USING ERRCODE = 'SR007';
        END IF;
        NEW.zone_id := v_zone_id;
    END IF;
    RETURN NEW;
END;
$$;

-- T9: terminal incident states cannot be left.
CREATE FUNCTION fn_incident_status_guard() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
BEGIN
    IF OLD.status IN ('closed','cancelled') AND NEW.status IS DISTINCT FROM OLD.status THEN
        RAISE EXCEPTION 'Cannot change status of a % incident', OLD.status
            USING ERRCODE = 'SR003';
    END IF;
    RETURN NEW;
END;
$$;

-- ---- Trigger wiring -------------------------------------------------------
CREATE TRIGGER trg_log_incident
    AFTER INSERT OR UPDATE OF status ON incident
    FOR EACH ROW EXECUTE FUNCTION fn_log_status_change('incident', 'incident_id');

CREATE TRIGGER trg_log_ambulance
    AFTER UPDATE OF status ON ambulance
    FOR EACH ROW EXECUTE FUNCTION fn_log_status_change('ambulance', 'ambulance_id');

CREATE TRIGGER trg_log_assignment
    AFTER INSERT OR UPDATE OF status ON assignment
    FOR EACH ROW EXECUTE FUNCTION fn_log_status_change('assignment', 'assignment_id');

CREATE TRIGGER trg_validate_log_entity
    BEFORE INSERT ON status_log
    FOR EACH ROW EXECUTE FUNCTION fn_validate_log_entity();

CREATE TRIGGER trg_status_log_immutable
    BEFORE UPDATE OR DELETE ON status_log
    FOR EACH ROW EXECUTE FUNCTION fn_status_log_immutable();

CREATE TRIGGER trg_zone_neighbour_symmetry
    AFTER INSERT OR DELETE ON zone_neighbour
    FOR EACH ROW EXECUTE FUNCTION fn_zone_neighbour_symmetry();

CREATE TRIGGER trg_assignment_guard
    BEFORE UPDATE OF status ON assignment
    FOR EACH ROW EXECUTE FUNCTION fn_assignment_guard();

CREATE TRIGGER trg_incident_set_zone
    BEFORE INSERT ON incident
    FOR EACH ROW EXECUTE FUNCTION fn_incident_set_zone();

CREATE TRIGGER trg_incident_status_guard
    BEFORE UPDATE OF status ON incident
    FOR EACH ROW EXECUTE FUNCTION fn_incident_status_guard();
