import { PageHeader } from "@/components/Page";
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
} from "@/lib/locale";
import { useAuth } from "@/_core/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import "leaflet/dist/leaflet.css";
import { CircleMarker, MapContainer, Polyline, TileLayer } from "react-leaflet";
import { CalendarDays, Navigation, Route, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { AccessDenied } from "./Tenants";

const allowed = ["admin", "manager", "rep"];
const color = {
  critical: "#c42b30",
  high: "#b8770f",
  normal: "#147d66",
  low: "#8b8b90",
};

export default function RoutesPage() {
  const { user } = useAuth();
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [repUserId, setRepUserId] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const dateValue = useMemo(() => new Date(`${date}T12:00:00Z`), [date]);
  const route = trpc.routing.optimizeDaily.useQuery(
    { date: dateValue, repUserId: repUserId ? Number(repUserId) : undefined },
    { enabled: submitted && !!user && allowed.includes(user.role) }
  );
  if (!user || !allowed.includes(user.role)) return <AccessDenied />;
  const stops = route.data?.stops ?? [];
  const center: [number, number] = stops.length
    ? [stops[0]!.latitude, stops[0]!.longitude]
    : [20, 0];
  const line = stops.map(
    stop => [stop.latitude, stop.longitude] as [number, number]
  );
  const distanceMiles = ((route.data?.distanceMeters ?? 0) / 1609.344).toFixed(
    1
  );
  const durationMinutes = Math.round((route.data?.durationSeconds ?? 0) / 60);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Daily route optimization"
        description="Priority-preserving multi-stop sequencing through the private OSRM service. Critical visits remain ahead of lower-priority stops."
      />
      <Card>
        <CardContent className="p-5">
          <form
            onSubmit={event => {
              event.preventDefault();
              setSubmitted(true);
            }}
            className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]"
          >
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary-foreground">
                Route date
              </label>
              <Input
                type="date"
                value={date}
                onChange={event => {
                  setDate(event.target.value);
                  setSubmitted(false);
                }}
              />
            </div>
            {user.role !== "rep" && (
              <div>
                <label className="mb-1 block text-xs font-medium text-secondary-foreground">
                  Rep user ID
                </label>
                <Input
                  value={repUserId}
                  onChange={event => {
                    setRepUserId(event.target.value);
                    setSubmitted(false);
                  }}
                  placeholder="Leave blank for your route"
                />
              </div>
            )}
            <Button className="self-end">
              <Navigation className="h-4 w-4" />
              Optimize route
            </Button>
          </form>
        </CardContent>
      </Card>
      {submitted && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Card>
              <CardContent className="p-4">
                <Route className="h-[18px] w-[18px] text-muted-foreground" />
                <p className="mt-3 text-sm font-medium">{distanceMiles} mi</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Estimated route distance
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <Timer className="h-[18px] w-[18px] text-muted-foreground" />
                <p className="mt-3 text-sm font-medium">
                  {durationMinutes} min
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Estimated driving time
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <CalendarDays className="h-[18px] w-[18px] text-primary" />
                <p className="mt-3 text-sm font-medium">{stops.length} stops</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {route.data?.provider === "osrm"
                    ? "OSRM-optimized"
                    : "Priority-preserving fallback"}
                </p>
              </CardContent>
            </Card>
          </div>
          <Card className="overflow-hidden">
            <CardContent className="p-0">
              <div className="h-[420px] bg-muted">
                <MapContainer
                  center={center}
                  zoom={stops.length ? 11 : 2}
                  className="h-full w-full"
                >
                  <TileLayer
                    url="/tiles/{z}/{x}/{y}.png"
                    attribution="&copy; OpenStreetMap contributors"
                  />
                  {line.length > 1 && (
                    <Polyline
                      positions={line}
                      pathOptions={{ color: "#147d66", weight: 4 }}
                    />
                  )}{" "}
                  {stops.map(stop => (
                    <CircleMarker
                      key={stop.plannedVisitId}
                      center={[stop.latitude, stop.longitude]}
                      radius={9}
                      pathOptions={{
                        color: color[stop.priority],
                        fillColor: color[stop.priority],
                        fillOpacity: 1,
                      }}
                    />
                  ))}
                </MapContainer>
              </div>
            </CardContent>
          </Card>
          <div className="grid gap-5 xl:grid-cols-[1fr_.85fr]">
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-medium">
                  Optimized stop sequence
                </h3>
                <div className="mt-4 space-y-3">
                  {stops.length ? (
                    stops.map(stop => (
                      <div
                        key={stop.plannedVisitId}
                        className="flex gap-3 rounded-lg border border-border p-3"
                      >
                        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium">
                          {stop.sequence}
                        </div>
                        <div>
                          <p className="font-medium">{stop.accountName}</p>
                          <p className="mt-1 text-xs capitalize text-muted-foreground">
                            <span
                              className="font-medium"
                              style={{ color: color[stop.priority] }}
                            >
                              {stop.priority}
                            </span>{" "}
                            · {formatTime(stop.plannedStartAt)}
                          </p>
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="py-10 text-center text-sm text-muted-foreground">
                      No coordinate-ready planned visits for this route.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-medium">Route exceptions</h3>
                <div className="mt-4 space-y-3">
                  {route.data?.skipped.length ? (
                    route.data.skipped.map(stop => (
                      <div
                        key={stop.plannedVisitId}
                        className="rounded-lg bg-warning-soft p-3"
                      >
                        <p className="text-sm font-medium">
                          {stop.accountName}
                        </p>
                        <p className="mt-1 text-xs text-warning">
                          {stop.reason}
                        </p>
                      </div>
                    ))
                  ) : (
                    <p className="py-10 text-center text-sm text-muted-foreground">
                      No coordinate exceptions.
                    </p>
                  )}{" "}
                  {route.data?.provider === "fallback" && (
                    <p className="rounded-lg border border-warning/25 bg-warning-soft p-3 text-xs text-warning">
                      OSRM was not available, so the route preserves priority
                      and uses straight-line estimates. Confirm OSRM readiness
                      before dispatch.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
