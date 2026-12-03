-- 011_pgrouting.sql
-- V2: road routing and token generation extensions.
-- pgRouting provides pgr_dijkstra / pgr_dijkstraCostMatrix; pgcrypto provides
-- gen_random_bytes for incident tracking tokens.

CREATE EXTENSION IF NOT EXISTS pgrouting;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
