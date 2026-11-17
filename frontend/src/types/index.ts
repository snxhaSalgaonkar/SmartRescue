/** Shared API response types. All field names mirror the Flask JSON envelope. */

export type Role = 'admin' | 'dispatcher' | 'crew' | 'hospital_staff';

export type IncidentStatus = 'reported' | 'dispatched' | 'in_progress' | 'closed' | 'cancelled';
export type AmbulanceStatus = 'available' | 'dispatched' | 'on_scene' | 'transporting' | 'out_of_service';
export type AssignmentStatus =
  | 'dispatched'
  | 'on_scene'
  | 'transporting'
  | 'arrived'
  | 'completed'
  | 'cancelled';
export type ReservationStatus = 'reserved' | 'released' | 'cancelled';

export interface CurrentUser {
  user_id: number;
  name: string;
  email: string;
  role: Role;
  is_active?: boolean;
  hospital_id?: number | null;
  ambulance_id?: number | null;
  csrf_token?: string;
}

export interface LoginData extends CurrentUser {
  csrf_token: string;
}

export interface GeoJsonGeometry {
  type: string;
  coordinates: unknown;
  [key: string]: unknown;
}

export interface IncidentType {
  incident_type_id: number;
  name: string;
  required_dept_id: number;
  required_dept_name?: string;
  min_ambulance_type_id: number;
  min_ambulance_type?: string;
  min_level?: number;
}

export interface Zone {
  zone_id: number;
  name: string;
  parent_zone_id: number | null;
  parent_name?: string | null;
  boundary?: GeoJsonGeometry | null;
}

export interface AmbulanceType {
  ambulance_type_id: number;
  name: string;
  level: number;
}

export interface Department {
  dept_id: number;
  name: string;
}

export interface Incident {
  incident_id: number;
  reported_at: string;
  severity: number;
  status: IncidentStatus;
  zone_id: number;
  zone_name?: string;
  incident_type_id: number;
  incident_type_name?: string;
  reported_by?: number;
  closed_at?: string | null;
  location?: GeoJsonGeometry | null;
  lon: number;
  lat: number;
  required_dept_id?: number;
  required_dept_name?: string;
  min_ambulance_type_id?: number;
  min_ambulance_type?: string;
  assignment_id?: number | null;
  assignment_status?: AssignmentStatus | null;
  dispatched_at?: string | null;
  on_scene_at?: string | null;
  transporting_at?: string | null;
  arrived_at?: string | null;
  released_at?: string | null;
  hospital_id?: number | null;
  hospital_name?: string | null;
  ambulance_id?: number | null;
  ambulance_reg?: string | null;
  ambulance_status?: AmbulanceStatus | null;
  ambulance_type?: string | null;
}

export interface AmbulanceCandidate {
  ambulance_id: number;
  reg_no: string;
  type_name: string;
  home_zone_id: number;
  zone_depth: number;
  distance_m: number;
}

export interface HospitalRecommendation {
  hospital_id: number;
  name: string;
  dept_id: number;
  available_beds: number;
  total_beds: number;
  distance_m: number;
  score: number;
}

export interface DispatchResult {
  assignment_id: number;
  incident_id: number;
  ambulance_id: number;
  reg_no: string;
  ambulance_type: string;
  distance_m: number;
  hospital_id: number;
  hospital_name: string;
  dept_id: number;
  available_beds: number;
  hospital_distance_m: number;
  status: AssignmentStatus;
}

export interface CancelResult {
  incident_id: number;
  status: IncidentStatus;
  cancelled_assignment_id: number | null;
}

export interface TimelineEntry {
  log_id: number;
  entity_type: string;
  entity_id: number;
  old_status: string | null;
  new_status: string;
  changed_at: string;
  changed_by: number | null;
  changed_by_name: string | null;
}

export interface MapIncident {
  incident_id: number;
  status: IncidentStatus;
  severity: number;
  reported_at: string;
  lat: number;
  lon: number;
  incident_type: string;
  zone: string;
}

export interface MapAmbulance {
  ambulance_id: number;
  reg_no: string;
  status: AmbulanceStatus;
  ambulance_type: string;
  lat: number;
  lon: number;
  zone: string;
  last_ping_at: string | null;
}

export interface MapHospital {
  hospital_id: number;
  name: string;
  lat: number;
  lon: number;
  available_beds: number;
  total_beds: number;
}

export interface MapSnapshot {
  incidents: MapIncident[];
  ambulances: MapAmbulance[];
  hospitals: MapHospital[];
  server_time: string;
}

export interface CrewAssignment {
  assignment_id: number;
  status: AssignmentStatus;
  dispatched_at: string;
  on_scene_at: string | null;
  transporting_at: string | null;
  arrived_at: string | null;
  incident_id: number;
  hospital_id: number;
  severity: number;
  incident_status: IncidentStatus;
  incident_location?: GeoJsonGeometry | null;
  incident_lon: number;
  incident_lat: number;
  incident_type: string;
  zone: string;
  hospital_name: string;
  hospital_lon: number;
  hospital_lat: number;
  reg_no: string;
  ambulance_status: AmbulanceStatus;
  ambulance_lon: number | null;
  ambulance_lat: number | null;
}

export interface CrewHistoryRow {
  assignment_id: number;
  status: AssignmentStatus;
  dispatched_at: string;
  on_scene_at: string | null;
  transporting_at: string | null;
  arrived_at: string | null;
  released_at: string | null;
  incident_id: number;
  severity: number;
  incident_type: string;
  zone: string;
  hospital_name: string;
}

export interface HospitalDepartment {
  dept_id: number;
  name: string;
  total_beds: number;
  available_beds: number;
  occupied_beds?: number;
}

export interface IncomingAssignment {
  assignment_id: number;
  status: AssignmentStatus;
  dispatched_at: string;
  on_scene_at: string | null;
  transporting_at: string | null;
  arrived_at: string | null;
  incident_id: number;
  severity: number;
  incident_status: IncidentStatus;
  incident_type: string;
  ambulance_reg: string;
  ambulance_type: string;
  crew_name: string | null;
}

export interface BedReservation {
  reservation_id: number;
  status: ReservationStatus;
  reserved_at: string;
  released_at: string | null;
  assignment_id: number;
  dept_id: number;
  department: string;
  incident_id: number;
  hospital_id: number;
  severity: number;
  incident_type: string;
}

export interface AdminUser {
  user_id: number;
  name: string;
  email: string;
  phone: string | null;
  role: Role;
  is_active: boolean;
  hospital_id: number | null;
  hospital_name?: string | null;
  ambulance_id: number | null;
  ambulance_reg?: string | null;
  created_at?: string;
}

export interface AdminAmbulance {
  ambulance_id: number;
  reg_no: string;
  status: AmbulanceStatus;
  last_ping_at: string | null;
  ambulance_type: string;
  level: number;
  home_zone_id: number;
  home_zone: string;
  lon: number | null;
  lat: number | null;
  crew_name: string | null;
}

export interface AdminHospital {
  hospital_id: number;
  name: string;
  is_active: boolean;
  lon: number;
  lat: number;
  total_beds: number;
  available_beds: number;
}

export interface AdminHospitalDepartment {
  hospital_id: number;
  dept_id: number;
  total_beds: number;
  available_beds: number;
}

export interface ResponseTimeRow {
  zone: string;
  hour_of_day: number;
  incidents: number;
  p50_s: number | null;
  p90_s: number | null;
  p95_s: number | null;
}

export interface HospitalLoadRow {
  hospital_id: number;
  name: string;
  total_beds: number;
  available_beds: number;
  occupancy_pct: number | null;
  load_rank: number;
}

export interface HotspotRow {
  cluster_id: number;
  incidents: number;
  centroid: GeoJsonGeometry | null;
}

export interface UtilisationRow {
  ambulance_id: number;
  reg_no: string;
  type_name: string;
  assignments: number;
  busy_seconds: number;
  utilisation_pct: number;
}

export interface AuditEntry {
  log_id: number;
  entity_type: string;
  entity_id: number;
  old_status: string | null;
  new_status: string;
  changed_at: string;
  changed_by: number | null;
  changed_by_name: string | null;
}

export interface ApiErrorDetail {
  field?: string;
  message?: string;
}

export type ApiErrorDetails = Record<string, unknown> | ApiErrorDetail[] | null;
