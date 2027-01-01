import { PageHeader, badgeTone } from "@/components/Page";
import AskData from "@/components/AskData";
import { formatDateTime } from "@/lib/locale";
import { useState } from "react";
import { CheckCircle2, Play, ShieldAlert } from "lucide-react";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export default function Analytics() {
  const [status, setStatus] = useState("open");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const utils = trpc.useUtils();
  const monitor = trpc.analytics.monitor.get.useQuery();
  const alerts = trpc.analytics.alerts.list.useQuery({ status: status as any });
  const runNow = trpc.analytics.monitor.runNow.useMutation({
    onSuccess: () => {
      utils.analytics.alerts.list.invalidate();
      utils.analytics.monitor.get.invalidate();
    },
  });
  const review = trpc.analytics.alerts.review.useMutation({
    onSuccess: () => utils.analytics.alerts.list.invalidate(),
  });
  const configure = trpc.analytics.monitor.configure.useMutation({
    onSuccess: () => utils.analytics.monitor.get.invalidate(),
  });
  const act = (
    id: string,
    action: "acknowledged" | "resolved" | "dismissed" | "reopened"
  ) => review.mutate({ id, action, note: notes[id] || undefined });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Ask your data"
        description="Answers come from your company's own records, and each one says which period and people it covers."
      />
      <div className="grid gap-5 xl:grid-cols-[1.22fr_.78fr]">
        <AskData />
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">Daily anomaly monitor</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              02:00 UTC after deployment; thresholds can be tuned after
              reviewing false positives.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <div className="rounded-lg bg-muted p-3">
                <p className="text-xs text-muted-foreground">Sample</p>
                <p className="text-xl font-medium">
                  {monitor.data?.sampleMultiplier ?? 3}×
                </p>
              </div>
              <div className="rounded-lg bg-muted p-3">
                <p className="text-xs text-muted-foreground">Expense</p>
                <p className="text-xl font-medium">
                  {monitor.data?.expenseMultiplier ?? 2}×
                </p>
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <Button variant="outline" onClick={() => runNow.mutate()}>
                <Play className="h-4 w-4" />
                Run now
              </Button>
              <Button
                disabled={!monitor.data}
                onClick={() =>
                  monitor.data &&
                  configure.mutate({
                    enabled: true,
                    sampleMultiplier: monitor.data.sampleMultiplier,
                    expenseMultiplier: monitor.data.expenseMultiplier,
                    territoryLookbackHours: monitor.data.territoryLookbackHours,
                  })
                }
              >
                Enable daily monitor
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
      <Card>
        <CardContent className="p-5">
          <div className="flex justify-between gap-3">
            <div className="flex gap-2">
              <ShieldAlert className="h-[18px] w-[18px] text-muted-foreground" />
              <div>
                <h3 className="text-base font-medium">Manager anomaly queue</h3>
                <p className="text-sm text-muted-foreground">
                  Review evidence with an immutable lifecycle note.
                </p>
              </div>
            </div>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger className="w-44">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {["open", "acknowledged", "resolved", "dismissed"].map(x => (
                  <SelectItem key={x} value={x}>
                    {x}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="mt-5 space-y-3">
            {alerts.data?.map((alert: any) => (
              <div
                key={alert.id}
                className="rounded-lg border border-border p-4"
              >
                <div className="flex flex-wrap justify-between gap-3">
                  <div className="flex gap-3">
                    <div>
                      <p className="font-medium capitalize">
                        {alert.anomalyType.replaceAll("_", " ")}{" "}
                        <Badge
                          className={`ms-2 capitalize ${badgeTone(alert.severity)}`}
                        >
                          {alert.severity}
                        </Badge>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Detected {formatDateTime(alert.detectedAt)}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    {alert.status === "open" && (
                      <>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => act(alert.id, "acknowledged")}
                        >
                          Acknowledge
                        </Button>
                        <Button
                          size="sm"
                          onClick={() => act(alert.id, "resolved")}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Resolve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => act(alert.id, "dismissed")}
                        >
                          Dismiss
                        </Button>
                      </>
                    )}
                    {(alert.status === "resolved" ||
                      alert.status === "dismissed") && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => act(alert.id, "reopened")}
                      >
                        Reopen
                      </Button>
                    )}
                  </div>
                </div>
                <Input
                  className="mt-3"
                  value={notes[alert.id] ?? ""}
                  onChange={e =>
                    setNotes({ ...notes, [alert.id]: e.target.value })
                  }
                  placeholder="Review note retained as immutable investigation evidence"
                />
              </div>
            ))}
            {!alerts.data?.length && (
              <div className="rounded-lg bg-muted p-8 text-center">
                <p className="mt-2 font-medium">No alerts in this state</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
