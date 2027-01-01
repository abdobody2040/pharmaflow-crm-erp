import { PageHeader, badgeTone } from "@/components/Page";
import { formatDate, formatDateTime, formatNumber } from "@/lib/locale";
import { useAuth } from "@/_core/hooks/useAuth";
import { useFeatures } from "@/_core/hooks/useFeatures";
import CalendarLink from "@/components/CalendarLink";
import NoteRemarks from "@/components/NoteRemarks";
import VisitBrief from "@/components/VisitBrief";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import {
  recordSyncAttempt,
  recordSyncFailure,
  statusForSyncFailure,
  statusTone,
  type SyncConnectionStatus,
  type SyncQueueMetadata,
} from "@/lib/syncConnection";
import { trpc } from "@/lib/trpc";
import {
  CircleStop,
  CloudCog,
  CloudOff,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const repRoles = ["admin", "manager", "rep"];
type QueuedVisit = SyncQueueMetadata & {
  clientMutationId: string;
  accountName: string;
  accountId?: string;
  plannedVisitId?: string;
  objective: string;
  productsDiscussed: string[];
  nextSteps?: string;
  occurredAt: string;
};
const queueKey = "pharmaflow-rep-web-queue";
const readQueue = (): QueuedVisit[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(queueKey) ?? "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed.map(item => {
      const entry = item as QueuedVisit;
      return {
        ...entry,
        syncAttempts:
          typeof entry.syncAttempts === "number" ? entry.syncAttempts : 0,
      };
    });
  } catch {
    return [];
  }
};
const isBrowserOnline = () =>
  typeof navigator === "undefined" ? true : navigator.onLine;

export default function RepWorkspace() {
  const { user } = useAuth();
  const has = useFeatures();
  const inField = !!user && repRoles.includes(user.role);
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const [query, setQuery] = useState("");
  const [selectedAccount, setSelectedAccount] = useState<{
    id: string;
    name: string;
    plannedVisitId?: string;
  } | null>(null);
  const [objective, setObjective] = useState("");
  const [products, setProducts] = useState("");
  const [nextSteps, setNextSteps] = useState("");
  const [queue, setQueue] = useState<QueuedVisit[]>([]);
  const [online, setOnline] = useState(isBrowserOnline);
  const [connectionStatus, setConnectionStatus] =
    useState<SyncConnectionStatus>(() =>
      isBrowserOnline() ? "ready" : "offline"
    );
  const [sampleProduct, setSampleProduct] = useState("");
  const [sampleLot, setSampleLot] = useState("");
  const [sampleExpiry, setSampleExpiry] = useState("");
  const [sampleQuantity, setSampleQuantity] = useState("");
  const dailyPlan = trpc.rep.dailyPlan.useQuery(undefined, {
    enabled: inField,
  });
  const hcpLookup = trpc.rep.hcpLookup.useQuery(
    { query },
    { enabled: inField }
  );
  const shift = trpc.rep.shift.current.useQuery(undefined, {
    enabled: inField && has("tracking"),
  });
  const inventory = trpc.rep.sampleInventory.useQuery(undefined, {
    enabled: inField && has("samples"),
  });
  const approvedContent = trpc.marketing.content.list.useQuery(undefined, {
    enabled: inField && has("marketing"),
  });
  const consent = trpc.rep.shift.consent.useMutation({
    onSuccess: data => start.mutate({ consentId: data.id }),
  });
  const start = trpc.rep.shift.start.useMutation({
    onSuccess: async () => {
      toast.success(
        "Shift active. Mobile background location reporting is enabled only during this shift."
      );
      await utils.rep.shift.current.invalidate();
    },
  });
  const stop = trpc.rep.shift.stop.useMutation({
    onSuccess: async () => {
      toast.success("Shift stopped. Location reporting ended immediately.");
      await utils.rep.shift.current.invalidate();
    },
  });
  const syncVisit = trpc.rep.syncVisit.useMutation();
  const checkout = trpc.rep.sampleCheckout.useMutation({
    onSuccess: async () => {
      setSampleProduct("");
      setSampleLot("");
      setSampleExpiry("");
      setSampleQuantity("");
      await utils.rep.sampleInventory.invalidate();
      toast.success("Immutable sample allocation recorded.");
    },
    onError: error => toast.error(error.message),
  });
  const recordPresentation = trpc.marketing.usage.record.useMutation({
    onSuccess: () => toast.success("Approved content presentation recorded."),
    onError: error => toast.error(error.message),
  });
  useEffect(() => {
    setQueue(readQueue());
    const handleOnline = () => {
      setOnline(true);
      setConnectionStatus("reconnecting");
      toast.success(
        tr("Network connection restored. Queued data is ready to sync.")
      );
    };
    const handleOffline = () => {
      setOnline(false);
      setConnectionStatus("offline");
      toast.warning(
        tr(
          "Network connection lost. New visit data will be saved safely for later sync."
        )
      );
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [tr]);

  const persistQueue = useCallback((next: QueuedVisit[]) => {
    localStorage.setItem(queueKey, JSON.stringify(next));
    setQueue(next);
  }, []);

  const updateQueueItem = useCallback((payload: QueuedVisit) => {
    setQueue(current => {
      const next = current.map(item =>
        item.clientMutationId === payload.clientMutationId ? payload : item
      );
      localStorage.setItem(queueKey, JSON.stringify(next));
      return next;
    });
  }, []);

  const enqueueVisit = useCallback((payload: QueuedVisit) => {
    setQueue(current => {
      if (
        current.some(item => item.clientMutationId === payload.clientMutationId)
      ) {
        return current;
      }
      const next = [...current, payload];
      localStorage.setItem(queueKey, JSON.stringify(next));
      return next;
    });
  }, []);
  if (!user || !repRoles.includes(user.role)) return <AccessDenied />;

  // Visits are permanent records, so a saved form must not be submitted twice.
  const clearVisitForm = () => {
    setSelectedAccount(null);
    setObjective("");
    setProducts("");
    setNextSteps("");
  };

  const syncPayload = async (payload: QueuedVisit, alreadyQueued = false) => {
    if (!isBrowserOnline()) {
      setOnline(false);
      setConnectionStatus("offline");
      const failedPayload = recordSyncFailure(
        payload,
        "Browser is offline",
        new Date().toISOString()
      );
      if (alreadyQueued) updateQueueItem(failedPayload);
      else {
        enqueueVisit(failedPayload);
        clearVisitForm();
      }
      toast.warning(
        tr("Offline: visit saved to the browser queue for later sync.")
      );
      return false;
    }

    setConnectionStatus("syncing");
    const attemptedPayload = recordSyncAttempt(
      payload,
      new Date().toISOString()
    );
    if (alreadyQueued) updateQueueItem(attemptedPayload);
    const {
      syncAttempts: _syncAttempts,
      lastAttemptAt: _lastAttemptAt,
      lastFailureReason: _lastFailureReason,
      ...visitPayload
    } = attemptedPayload;
    try {
      await syncVisit.mutateAsync({
        ...visitPayload,
        occurredAt: new Date(visitPayload.occurredAt),
      });
      setConnectionStatus("ready");
      // Not awaited: a slow refresh must not keep a synced visit in the queue.
      void utils.rep.dailyPlan.invalidate();
      if (!alreadyQueued) clearVisitForm();
      toast.success(tr("Visit synced through immutable evidence path."));
      return true;
    } catch (error) {
      const failure = statusForSyncFailure(error, isBrowserOnline());
      if (failure) {
        setConnectionStatus(failure);
        const failureReason =
          failure === "offline"
            ? "Browser went offline during sync"
            : `Server unavailable: ${
                error instanceof Error ? error.message : "transport failure"
              }`;
        const failedPayload = recordSyncFailure(
          attemptedPayload,
          failureReason,
          new Date().toISOString()
        );
        if (alreadyQueued) updateQueueItem(failedPayload);
        else {
          enqueueVisit(failedPayload);
          clearVisitForm();
        }
        toast.error(
          failure === "offline"
            ? tr(
                "Network connection lost. Your visit was saved for later sync."
              )
            : tr(
                "Server is unreachable. Your visit was saved and will remain queued until retry."
              )
        );
      } else {
        setConnectionStatus("ready");
        toast.error(
          error instanceof Error ? error.message : tr("Unable to sync visit.")
        );
      }
      return false;
    }
  };

  const connectionLabel = {
    ready: tr("Connected to server · sync ready"),
    syncing: tr("Syncing data with server…"),
    offline: tr("Offline · data is protected in this device queue"),
    reconnecting: tr("Connection restored · checking server…"),
    "server-unreachable": tr("Server unreachable · queued data is protected"),
  }[connectionStatus];
  const queueSummary = queue.length
    ? tr("{count} visit record(s) waiting to sync.").replace(
        "{count}",
        String(queue.length)
      )
    : tr("No visit data is waiting to sync.");
  const ConnectionIcon =
    connectionStatus === "ready"
      ? Wifi
      : connectionStatus === "offline"
        ? WifiOff
        : connectionStatus === "server-unreachable"
          ? CloudOff
          : CloudCog;
  const connectionTone = statusTone(connectionStatus);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedAccount) return toast.error("Select an HCP/account first.");
    const payload: QueuedVisit = {
      clientMutationId: crypto.randomUUID(),
      accountId: selectedAccount.id,
      accountName: selectedAccount.name,
      plannedVisitId: selectedAccount.plannedVisitId,
      objective,
      productsDiscussed: products
        .split(",")
        .map(value => value.trim())
        .filter(Boolean),
      nextSteps: nextSteps || undefined,
      occurredAt: new Date().toISOString(),
    };
    void syncPayload(payload);
  };
  const flushQueue = async () => {
    if (!queue.length) return;
    if (!isBrowserOnline()) {
      setOnline(false);
      setConnectionStatus("offline");
      toast.warning(
        tr(
          "Network connection is still unavailable. Queued data remains protected."
        )
      );
      return;
    }
    let remaining = [...queue];
    for (const payload of queue) {
      const synced = await syncPayload(payload, true);
      if (!synced) break;
      remaining = remaining.slice(1);
      persistQueue(remaining);
    }
    if (!remaining.length) {
      toast.success(tr("All queued visit data is now synced."));
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Today’s route"
        description="Visit work is captured through immutable sync operations. Web keeps a small browser queue; mobile uses its local encrypted SQLite store."
        actions={
          !has("tracking") ? undefined : shift.data ? (
            <Button variant="outline" onClick={() => stop.mutate()}>
              <CircleStop className="h-4 w-4" />
              Stop shift
            </Button>
          ) : (
            <Button
              onClick={() =>
                consent.mutate({
                  policyVersion: "rep-location-v1",
                  retentionDays: 90,
                })
              }
            >
              <MapPin className="h-4 w-4" />
              Start shift
            </Button>
          )
        }
      />
      <div
        aria-live="polite"
        data-i18n-dynamic
        data-testid="sync-connection-status"
        className={`flex items-center gap-3 rounded-lg border px-4 py-3 text-sm ${
          connectionTone === "success"
            ? "border-primary/20 bg-success-soft text-success"
            : connectionTone === "warning"
              ? "border-warning/25 bg-warning-soft text-warning"
              : "bg-muted text-secondary-foreground"
        }`}
      >
        <ConnectionIcon
          className={`h-5 w-5 shrink-0 ${
            connectionStatus === "syncing" ||
            connectionStatus === "reconnecting"
              ? "animate-spin"
              : ""
          }`}
        />
        <div className="min-w-0 flex-1">
          <p className="font-medium">{connectionLabel}</p>
          <p className="mt-0.5 text-xs ">{queueSummary}</p>
        </div>
        {queue.length > 0 && online && connectionStatus !== "syncing" && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void flushQueue()}
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {tr("Retry sync")}
          </Button>
        )}
      </div>
      {shift.data && (
        <p className="flex items-start gap-2 text-sm leading-6 text-muted-foreground">
          <ShieldCheck className="mt-1 h-4 w-4 shrink-0" />
          Active shift: mobile captures every 60 seconds, or every 15 seconds
          near a planned HCP stop. Stop ends tracking immediately.
        </p>
      )}
      <div className="grid gap-5 xl:grid-cols-[1.05fr_.95fr]">
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">Daily call plan</h3>
            <div className="mt-4 space-y-3">
              {dailyPlan.data?.length ? (
                dailyPlan.data.map(row => (
                  <button
                    key={row.plan.id}
                    onClick={() =>
                      setSelectedAccount(
                        row.account
                          ? {
                              id: row.account.id,
                              name: row.account.name,
                              plannedVisitId: row.plan.id,
                            }
                          : null
                      )
                    }
                    className="w-full rounded-lg border border-border bg-muted p-4 text-start transition-colors hover:border-input"
                  >
                    <div className="flex justify-between gap-3">
                      <div>
                        <p className="font-medium">
                          {row.account?.name ?? "Unassigned account"}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {row.plan.objective ?? "Planned call"}
                        </p>
                      </div>
                      <Badge
                        className={`h-fit capitalize ${badgeTone(row.plan.priority)}`}
                      >
                        {row.plan.priority}
                      </Badge>
                    </div>
                    <p className="mt-3 text-xs text-muted-foreground">
                      {formatDateTime(row.plan.plannedStartAt)}
                    </p>
                  </button>
                ))
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">
                  No planned calls assigned for today.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
        {has("samples") && (
          <Card>
            <CardContent className="p-5">
              <h3 className="text-base font-medium">Sample inventory</h3>
              <form
                onSubmit={event => {
                  event.preventDefault();
                  checkout.mutate({
                    clientMutationId: crypto.randomUUID(),
                    productName: sampleProduct,
                    lotNumber: sampleLot,
                    expiryDate: new Date(`${sampleExpiry}T00:00:00Z`),
                    quantity: sampleQuantity,
                  });
                }}
                className="mt-4 grid gap-2 sm:grid-cols-2"
              >
                <Input
                  required
                  value={sampleProduct}
                  onChange={event => setSampleProduct(event.target.value)}
                  placeholder="Product"
                />
                <Input
                  required
                  value={sampleLot}
                  onChange={event => setSampleLot(event.target.value)}
                  placeholder="Lot number"
                />
                <Input
                  required
                  type="date"
                  value={sampleExpiry}
                  onChange={event => setSampleExpiry(event.target.value)}
                />
                <Input
                  required
                  value={sampleQuantity}
                  onChange={event => setSampleQuantity(event.target.value)}
                  placeholder="Quantity"
                />
                <Button className="sm:col-span-2" disabled={checkout.isPending}>
                  Check out sample
                </Button>
              </form>
              <div className="mt-5 space-y-3">
                {inventory.data?.length ? (
                  inventory.data.map(item => (
                    <div key={item.id} className="rounded-lg bg-muted p-3">
                      <p className="text-sm font-medium">{item.productName}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Lot {item.lotNumber} · Qty {item.quantity}
                      </p>
                    </div>
                  ))
                ) : (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    No checked-out sample records.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
      <Card>
        <CardContent className="p-5">
          <h3 className="text-base font-medium">
            HCP lookup and visit capture
          </h3>
          <div className="mt-4 grid gap-5 lg:grid-cols-[.8fr_1.2fr]">
            <div>
              <Input
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Search HCP or account"
              />
              <div className="mt-3 max-h-72 space-y-2 overflow-auto">
                {hcpLookup.data
                  ?.filter(
                    account =>
                      !query ||
                      account.name.toLowerCase().includes(query.toLowerCase())
                  )
                  .map(account => (
                    <button
                      key={account.id}
                      onClick={() =>
                        setSelectedAccount({
                          id: account.id,
                          name: account.name,
                        })
                      }
                      className={`w-full rounded-lg border p-3 text-start text-sm ${selectedAccount?.id === account.id ? "border-primary bg-success-soft" : "border-border hover:bg-muted"}`}
                    >
                      <p className="font-medium">{account.name}</p>
                      <p className="mt-1 text-xs capitalize text-muted-foreground">
                        {account.accountType} · {account.specialty ?? "General"}
                      </p>
                    </button>
                  ))}
              </div>
            </div>
            <form onSubmit={submit} className="space-y-3">
              <p className="text-sm font-medium">
                {selectedAccount
                  ? selectedAccount.name
                  : "Select an HCP to begin"}
              </p>
              {selectedAccount && <VisitBrief accountId={selectedAccount.id} />}
              <textarea
                required
                value={objective}
                onChange={event => setObjective(event.target.value)}
                className="min-h-24 w-full rounded-lg border p-3 text-sm"
                placeholder="Visit objective"
              />
              <Input
                required
                value={products}
                onChange={event => setProducts(event.target.value)}
                placeholder="Products discussed, comma separated"
              />
              <textarea
                value={nextSteps}
                onChange={event => setNextSteps(event.target.value)}
                className="min-h-20 w-full rounded-lg border p-3 text-sm"
                placeholder="Next steps"
              />
              <NoteRemarks
                note={[objective, nextSteps].filter(Boolean).join("\n")}
                accountId={selectedAccount?.id}
              />
              <div className="flex items-center justify-between gap-3">
                <span
                  className={`text-xs font-medium ${online ? "text-primary" : "text-muted-foreground"}`}
                >
                  {connectionLabel}
                </span>
                <Button disabled={connectionStatus === "syncing"}>
                  Record visit
                </Button>
              </div>
            </form>
          </div>
        </CardContent>
      </Card>
      <CalendarLink />
      {has("marketing") && (
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">
              Approved content for HCP discussion
            </h3>
            <p className="mt-2 text-sm text-muted-foreground">
              Only currently approved materials can be presented. Each
              presentation is immutable evidence tied to the selected HCP.
            </p>
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {approvedContent.data?.length ? (
                approvedContent.data.map(item => (
                  <div
                    key={item.id}
                    className="rounded-lg border border-border p-4"
                  >
                    <p className="font-medium">{item.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.contentType} · version {item.version}
                    </p>
                    <p className="mt-3 line-clamp-3 text-sm text-secondary-foreground">
                      {item.description ?? item.body}
                    </p>
                    <Button
                      size="sm"
                      className="mt-4"
                      disabled={
                        !selectedAccount || recordPresentation.isPending
                      }
                      onClick={() =>
                        selectedAccount &&
                        recordPresentation.mutate({
                          contentId: item.id,
                          accountId: selectedAccount.id,
                          eventType: "presented",
                          occurredAt: new Date(),
                        })
                      }
                    >
                      Record shown
                    </Button>
                  </div>
                ))
              ) : (
                <p className="py-6 text-sm text-muted-foreground">
                  No approved materials are currently available.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}
      {queue.length > 0 && (
        <button
          onClick={() => void flushQueue()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border bg-muted p-3 text-sm font-medium text-muted-foreground"
        >
          <RefreshCw className="h-4 w-4" />
          {tr("Sync queued visits")}
        </button>
      )}
      {queue.length > 0 && (
        <div
          data-i18n-dynamic
          className="space-y-2 rounded-lg border border-border bg-card p-4 text-xs text-secondary-foreground"
        >
          {queue.map(item => (
            <div
              key={item.clientMutationId}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="font-medium">{item.accountName}</span>
              <span>
                {tr("Attempts")}: {item.syncAttempts ?? 0}
                {item.lastAttemptAt
                  ? ` · ${formatDateTime(item.lastAttemptAt)}`
                  : ""}
              </span>
              {item.lastFailureReason && (
                <span className="w-full text-warning">
                  {tr("Last failure")}: {item.lastFailureReason}
                </span>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
