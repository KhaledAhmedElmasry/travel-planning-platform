// P-38 Manage flight: /airline/flights/[id]
// Part: T5 Airline dashboard
// Requirements: FLT-04, FLT-05, FLT-06, FLT-30
// Endpoints: GET, PATCH /api/flights/{id}; GET /api/airlines/{id}/flights; POST /api/flights/{id}/cancel; POST /api/flights/{id}/cabins; PATCH /api/flights/{id}/cabins/{cabinId}
// Rendering: Dynamic SSR + Client Components. Source: .md section 9 "Admin / Moderator Dashboards"; Client Components for the interactive form, as section 9 says "where browser-side interactivity is required".
// Spec: MILESTONE2_FRONTEND_SPEC.md (page P-38). Use a shell and kit components (frontend/README.md).
// TODO: not built yet. Replace this stub.
export default function Page() {
  return (
    <main className="p-8">
      <h1 className="text-2xl font-bold">Manage flight</h1>
      <p className="text-muted-foreground">Not built yet.</p>
    </main>
  );
}
