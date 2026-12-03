# SmartRescue — UI/UX Design System

Companion to `documents/Architecture.md` §9 and PRD §10 (Usability / Responsiveness). This is the authoritative visual and interaction design for the frontend.

## 1. Design principles
1. **Calm under pressure.** Dispatchers and crew use this in emergencies: high contrast, large touch targets, no decorative clutter, one obvious primary action per screen.
2. **Status at a glance.** Consistent status colours and labels everywhere (map markers, badges, tables, buttons).
3. **One source of truth.** Every screen reads from the API; no hardcoded operational data. Optimistic UI only for form submission feedback.
4. **Explicit states.** Every data view shows loading, empty, error (with retry) and success states. Every destructive action is confirmed.
5. **Mobile-first crew.** Crew screens work one-handed on a phone; dispatcher/admin screens scale up to wide dashboards.

## 2. Information architecture
- Public: `/login`
- Dispatcher: `/dispatcher` (live map + active incidents), `/dispatcher/incidents/new`, `/dispatcher/incidents/[id]`
- Crew: `/crew`, `/crew/history`
- Hospital: `/hospital`, `/hospital/incoming`
- Admin: `/admin`, `/admin/users`, `/admin/ambulances`, `/admin/hospitals`, `/admin/zones`, `/admin/incident-types`, `/admin/analytics`, `/admin/audit`

Role guard: middleware + a client-side `RoleGuard`; the API remains the real enforcement point.

## 3. Layout
- Authenticated shell: fixed left sidebar (collapses to icons on tablet, bottom nav on mobile), top bar with page title, current user, role badge and logout.
- Content: max-width container, 24px padding, 16px card radius, 24px card padding, 12px gaps.
- Two-column dashboard grid on desktop (`lg:grid-cols-3`), single column on mobile.

## 4. Colour system (Tailwind tokens)
| Token | Hex | Use |
|---|---|---|
| `ink` | `#0f172a` | primary text |
| `slate` | `#64748b` | secondary text |
| `surface` | `#ffffff` | cards |
| `canvas` | `#f1f5f9` | page background |
| `brand` | `#0e7490` (cyan-700) | primary actions, links, active nav |
| `brand-dark` | `#155e75` | hover / focus |
| `danger` | `#dc2626` | critical, cancel, errors |
| `warning` | `#d97706` | severity 4, out of service |
| `success` | `#059669` | available, completed |
| `info` | `#2563eb` | dispatched, in progress |

Status colours (shared map markers + badges):
- incident `reported` = warning; `dispatched`/`in_progress` = info; `closed` = success; `cancelled` = slate.
- ambulance `available` = success; `dispatched`/`on_scene`/`transporting` = info; `out_of_service` = slate/danger.
- assignment `dispatched` = info; `on_scene` = violet; `transporting` = warning; `arrived` = success; `completed` = slate; `cancelled` = danger.
- severity 1–2 = success, 3 = warning, 4 = orange, 5 = danger.

## 5. Typography & spacing
- System UI font stack (fast, legible, no external font dependency).
- Scale: `text-xs` labels, `text-sm` table/meta, `text-base` body, `text-xl`/`text-2xl` headings, `text-3xl` KPIs.
- Spacing on a 4px grid; touch targets ≥ 44px.

## 6. Components
`Button` (primary/secondary/ghost/danger, loading), `Input`/`Select`/`Textarea` with labels + inline errors, `Badge`, `Card`, `Table` (responsive, empty state), `Modal` (confirmations), `Toast` (success/error), `StatCard`, `Skeleton`/`Spinner`, `EmptyState`, `ErrorState`, `StatusBadge`, `SeverityBadge`.

Map: `LiveMap` polls `/api/map/snapshot` every 5s; custom coloured div icons; popups with key details; `LocationPicker` supports click-to-place plus manual lat/lon entry. Leaflet is dynamically imported (SSR off).

## 7. Motion & accessibility
- Subtle 150ms transitions on hover/focus, fade-in for toasts and modals; no distracting animation.
- Semantic HTML, labelled form controls, `aria-live` for toasts, visible focus rings, keyboard-operable modals, `role`/`aria-current` on nav, colour never the sole status indicator (always text label too).

## 8. Copy & error handling
`errorMessages.ts` maps API `error.code` to friendly text (e.g. `NO_AMBULANCE_AVAILABLE` → "No ambulance is free right now. Try again or widen the search."). Unknown codes fall back to a generic message plus a "Try again" action. No raw exception text in the UI.
