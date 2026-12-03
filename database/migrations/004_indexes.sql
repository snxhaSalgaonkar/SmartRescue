-- 004_indexes.sql

-- Spatial (GiST) indexes: the core of the nearest-ambulance performance claim.
CREATE INDEX idx_incident_location   ON incident  USING GIST (location);
CREATE INDEX idx_ambulance_location  ON ambulance USING GIST (last_location);
CREATE INDEX idx_hospital_location   ON hospital  USING GIST (location);
CREATE INDEX idx_zone_boundary       ON zone      USING GIST (boundary);

-- Structural guarantee against double-booking (BR1).
CREATE UNIQUE INDEX uq_assignment_one_active_per_ambulance
    ON assignment (ambulance_id)
    WHERE status IN ('dispatched','on_scene','transporting','arrived');

-- One active assignment per incident (AD10).
CREATE UNIQUE INDEX uq_assignment_one_active_per_incident
    ON assignment (incident_id)
    WHERE status IN ('dispatched','on_scene','transporting','arrived');

-- Supporting B-tree indexes.
CREATE INDEX idx_ambulance_available_zone ON ambulance (home_zone_id) WHERE status = 'available';
CREATE INDEX idx_assignment_incident      ON assignment (incident_id);
CREATE INDEX idx_assignment_hospital_open ON assignment (hospital_id)
    WHERE status IN ('dispatched','on_scene','transporting','arrived');
CREATE INDEX idx_incident_status          ON incident (status) WHERE status NOT IN ('closed','cancelled');
CREATE INDEX idx_incident_zone_time       ON incident (zone_id, reported_at);
CREATE INDEX idx_status_log_entity        ON status_log (entity_type, entity_id, changed_at);
CREATE INDEX idx_status_log_time          ON status_log (changed_at);
CREATE INDEX idx_bed_reservation_status   ON bed_reservation (status);
CREATE INDEX idx_user_role                ON app_user (role) WHERE is_active;
