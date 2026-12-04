'use client';

import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import { severityMeta, statusMeta } from '@/lib/statusLabels';
import { formatAge, formatTime } from '@/lib/format';
import { geoJsonLineToLatLngs, isValidLatLng, type LatLngTuple } from '@/lib/map';
import type { GeoJsonGeometry, MapAmbulance, MapHospital, MapSnapshot } from '@/types';

function makeIcon(color: string, glyph: string, square = false): L.DivIcon {
  return L.divIcon({
    className: 'map-div-icon',
    html: `<div class="map-pin${square ? ' map-pin--hospital' : ''}" style="background:${color}">${glyph}</div>`,
    iconSize: [28, 28],
    iconAnchor: [14, 14],
    popupAnchor: [0, -14],
  });
}

function ambulanceTypeColor(type: string): string {
  switch (type.trim().toUpperCase()) {
    case 'BLS': return '#16a34a'; // green
    case 'ALS': return '#2563eb'; // blue
    case 'ICU': return '#dc2626'; // red
    default: return '#64748b';
  }
}

function FitBounds({ points }: { points: LatLngTuple[] }) {
  const map = useMap();
  const fitted = useRef(false);
  useEffect(() => {
    if (fitted.current || points.length === 0) return;
    map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 14 });
    fitted.current = true;
    // Fit once on first data load; later polls must not move the user's view.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, points.length]);
  return null;
}

export function LeafletCanvas({
  snapshot,
  center,
}: {
  snapshot: MapSnapshot;
  center: LatLngTuple;
}) {
  const points: LatLngTuple[] = [
    ...snapshot.incidents.map((item) => [item.lat, item.lon] as LatLngTuple),
    ...snapshot.ambulances.map((item) => [item.lat, item.lon] as LatLngTuple),
    ...snapshot.hospitals.map((item) => [item.lat, item.lon] as LatLngTuple),
  ];

  return (
    <MapContainer center={center} zoom={12} scrollWheelZoom className="h-full w-full">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={points} />

      {snapshot.hospitals.map((hospital) => (
        <Marker
          key={`h-${hospital.hospital_id}`}
          position={[hospital.lat, hospital.lon]}
          icon={makeIcon('#0e7490', 'H', true)}
        >
          <Popup>
            <strong>{hospital.name}</strong>
            <br />
            {hospital.available_beds} / {hospital.total_beds} beds free
          </Popup>
        </Marker>
      ))}

      {snapshot.ambulances.map((ambulance) => (
        <Marker
          key={`a-${ambulance.ambulance_id}`}
          position={[ambulance.lat, ambulance.lon]}
          icon={makeIcon(ambulanceTypeColor(ambulance.ambulance_type), 'A')}
        >
          <Popup>
            <strong>{ambulance.reg_no}</strong> · {ambulance.ambulance_type}
            <br />
            {statusMeta(ambulance.status, 'ambulance').label} · {ambulance.zone}
            <br />
            {ambulance.position_source === 'home_zone'
              ? 'Approximate home-zone position'
              : ambulance.position_source === 'stale'
                ? `Last known GPS position · stale ${formatAge(ambulance.last_ping_at)}`
                : `${ambulance.position_source === 'manual' ? 'Manual' : 'GPS'} · ${formatAge(ambulance.last_ping_at)}`} · {formatTime(ambulance.last_ping_at)}
          </Popup>
        </Marker>
      ))}

      {snapshot.incidents.map((incident) => (
        <Marker
          key={`i-${incident.incident_id}`}
          position={[incident.lat, incident.lon]}
          icon={makeIcon(statusMeta(incident.status, 'incident').markerColor, String(incident.severity))}
        >
          <Popup>
            <strong>#{incident.incident_id} · {incident.incident_type}</strong>
            <br />
            {severityMeta(incident.severity).label}
            <br />
            {statusMeta(incident.status, 'incident').label} · {incident.zone}
            <br />
            Reported {formatTime(incident.reported_at)}
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}

export interface RouteMarker {
  position: LatLngTuple;
  label: string;
  color?: string;
  glyph?: string;
  square?: boolean;
}

/** Map with an optional GeoJSON route polyline and labelled markers. */
export function RouteCanvas({
  route,
  markers = [],
  center,
}: {
  route: GeoJsonGeometry | null;
  markers?: RouteMarker[];
  center: LatLngTuple;
}) {
  const line = geoJsonLineToLatLngs(route);
  const validMarkers = markers.filter((marker) => isValidLatLng(marker.position));
  const points: LatLngTuple[] = [...line, ...validMarkers.map((marker) => marker.position)];

  return (
    <MapContainer center={center} zoom={12} scrollWheelZoom className="h-full w-full">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={points} />

      {line.length > 1 && (
        <Polyline
          positions={line}
          pathOptions={{ color: '#0e7490', weight: 5, opacity: 0.85 }}
        />
      )}

      {validMarkers.map((marker, index) => (
        <Marker
          key={`${marker.label}-${index}`}
          position={marker.position}
          icon={makeIcon(marker.color ?? '#0e7490', marker.glyph ?? String(index + 1), marker.square)}
        >
          <Popup>{marker.label}</Popup>
        </Marker>
      ))}
    </MapContainer>
  );
}

function ClickHandler({ onPick }: { onPick: (position: LatLngTuple) => void }) {  useMapEvents({
    click(event) {
      onPick([event.latlng.lat, event.latlng.lng]);
    },
  });
  return null;
}

function Recenter({ position }: { position: LatLngTuple | null }) {
  const map = useMap();
  useEffect(() => {
    if (position) map.setView(position, map.getZoom());
  }, [map, position?.[0], position?.[1]]);
  return null;
}

export function LocationCanvas({
  position,
  center,
  ambulances = [],
  hospitals = [],
  onPick,
}: {
  position: LatLngTuple | null;
  center: LatLngTuple;
  ambulances?: MapAmbulance[];
  hospitals?: MapHospital[];
  onPick: (position: LatLngTuple) => void;
}) {
  const points: LatLngTuple[] = [
    ...ambulances.map((item) => [item.lat, item.lon] as LatLngTuple),
    ...hospitals.map((item) => [item.lat, item.lon] as LatLngTuple),
  ];

  return (
    <MapContainer center={center} zoom={9} scrollWheelZoom className="h-full w-full">
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitBounds points={points} />
      <ClickHandler onPick={onPick} />
      <Recenter position={position} />
      {hospitals.map((hospital) => (
        <Marker
          key={`picker-h-${hospital.hospital_id}`}
          position={[hospital.lat, hospital.lon]}
          icon={makeIcon('#0e7490', 'H', true)}
        >
          <Popup>
            <strong>{hospital.name}</strong>
            <br />
            {hospital.available_beds} / {hospital.total_beds} beds available
          </Popup>
        </Marker>
      ))}
      {ambulances.map((ambulance) => (
        <Marker
          key={`picker-a-${ambulance.ambulance_id}`}
          position={[ambulance.lat, ambulance.lon]}
          icon={makeIcon(ambulanceTypeColor(ambulance.ambulance_type), 'A')}
        >
          <Popup>
            <strong>{ambulance.reg_no}</strong> · {ambulance.ambulance_type}
            <br />
            {statusMeta(ambulance.status, 'ambulance').label} · {ambulance.zone}
            <br />
            {ambulance.position_source === 'home_zone'
              ? 'Approximate home-zone position'
              : ambulance.position_source === 'stale'
                ? `Last known GPS position · stale ${formatAge(ambulance.last_ping_at)}`
                : `${ambulance.position_source === 'manual' ? 'Manual' : 'GPS'} position · ${formatAge(ambulance.last_ping_at)}`}
          </Popup>
        </Marker>
      ))}
      {position && <Marker position={position} icon={makeIcon('#dc2626', '!')} />}
    </MapContainer>
  );
}
