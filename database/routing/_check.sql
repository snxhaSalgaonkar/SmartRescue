\timing on
SELECT set_config('smartrescue.routing_enabled', 'false', false);
SELECT ambulance_id, travel_time_s, rank_source, zone_depth
FROM find_ambulances_ranked(50001, 10, 60)
LIMIT 3;
SELECT hospital_id, travel_time_s, rank_source, round(score::numeric, 4) score
FROM find_hospitals_ranked(50001, 5, 0.7, 0.3)
LIMIT 3;
SELECT set_config('smartrescue.routing_enabled', 'true', false);
SELECT ambulance_id, travel_time_s, rank_source
FROM find_ambulances_ranked(50001, 2, 60);
