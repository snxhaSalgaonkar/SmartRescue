-- 013_v2_columns.sql
-- V2 columns: latest-position metadata, assignment road/ETA/readiness snapshot,
-- and the public tracking token.

ALTER TABLE ambulance
    ADD COLUMN IF NOT EXISTS location_accuracy_m DOUBLE PRECISION
        CHECK (location_accuracy_m IS NULL OR location_accuracy_m >= 0),
    ADD COLUMN IF NOT EXISTS location_source VARCHAR(10)
        CHECK (location_source IS NULL OR location_source IN ('gps', 'manual')),
    ADD COLUMN IF NOT EXISTS heading_deg DOUBLE PRECISION
        CHECK (heading_deg IS NULL OR heading_deg BETWEEN 0 AND 360),
    ADD COLUMN IF NOT EXISTS speed_mps DOUBLE PRECISION
        CHECK (speed_mps IS NULL OR speed_mps >= 0);

ALTER TABLE assignment
    ADD COLUMN IF NOT EXISTS road_distance_m DOUBLE PRECISION
        CHECK (road_distance_m IS NULL OR road_distance_m >= 0),
    ADD COLUMN IF NOT EXISTS dispatch_eta_seconds INTEGER
        CHECK (dispatch_eta_seconds IS NULL OR dispatch_eta_seconds >= 0),
    ADD COLUMN IF NOT EXISTS dispatch_route_geom GEOMETRY(LineString, 4326),
    ADD COLUMN IF NOT EXISTS hospital_road_distance_m DOUBLE PRECISION
        CHECK (hospital_road_distance_m IS NULL OR hospital_road_distance_m >= 0),
    ADD COLUMN IF NOT EXISTS hospital_eta_seconds INTEGER
        CHECK (hospital_eta_seconds IS NULL OR hospital_eta_seconds >= 0),
    ADD COLUMN IF NOT EXISTS hospital_prepared_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS hospital_prepared_by INTEGER REFERENCES app_user(user_id);

ALTER TABLE incident
    ADD COLUMN IF NOT EXISTS tracking_token TEXT,
    ADD COLUMN IF NOT EXISTS tracking_expires_at TIMESTAMPTZ;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'incident_tracking_token_len'
    ) THEN
        ALTER TABLE incident
            ADD CONSTRAINT incident_tracking_token_len
            CHECK (tracking_token IS NULL OR length(tracking_token) >= 32);
    END IF;
END $$;
