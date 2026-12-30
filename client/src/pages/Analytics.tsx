import { PageHeader, badgeTone } from "@/components/Page";
import {
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
} from "@/lib/locale";
import { useState } from "react";
import { CheckCircle2, Play, Send, ShieldAlert } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { useFeatures } from "@/_core/hooks/useFeatures";
import type { Feature } from "@shared/features";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

const prompts: Array<{ text: string; feature?: Feature }> = [
  { text: "Show visit activity for the last 90 days", feature: "visits" },
  { text: "Show approved expense spend by category", feature: "hr" },
  {
    text: "Show recorded sample distribution by product",
    feature: "samples",
  },
  { text: "Show active accounts by tier" },
];
function ResultChart({ result }: { result: any }) {
  if (!result.rows.length) return null;
  const Chart = result.plan.chart === "line" ? LineChart : BarChart;
  return (
    <div className="mt-5 h-60 rounded-lg border border-border bg-card p-3">
      <ResponsiveContainer width="100%" height="100%">
        <Chart data={result.rows}>
          <CartesianGrid vertical={false} stroke="var(--border)" />
          <XAxis dataKey={result.plan.xKey} tick={{ fontSize: 11 }} />
          <YAxis tick={{ fontSize: 11 }} />
          <Tooltip />
          {result.plan.chart === "line" ? (
            <Line
              type="monotone"
              dataKey={result.plan.yKey}
              stroke="var(--primary)"
              strokeWidth={2}
            />
          ) : (
            <Bar
              dataKey={result.plan.yKey}
              fill="var(--primary)"
              maxBarSize={48}
              radius={[4, 4, 0, 0]}
            />
          )}
        </Chart>
      </ResponsiveContainer>
    </div>
  );
}
export default function Analytics() {
  const has = useFeatures();
  const suggestions = prompts
    .filter(prompt => !prompt.feature || has(prompt.feature))
    .map(prompt => prompt.text);
  const [question, setQuestion] = useState(suggestions[0]);
  const [status, setStatus] = useState("open");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const utils = trpc.useUtils();
  const ask = trpc.analytics.ask.useMutation();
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
  const result = ask.data;
  const act = (
    id: string,
    action: "acknowledged" | "resolved" | "dismissed" | "reopened"
  ) => review.mutate({ id, action, note: notes[id] || undefined });
  return (
    <div className="space-y-6">
      <PageHeader
        title="Ask your operational data"
        description="Approved semantic metrics only; tenant data never reaches free-form SQL."
      />
      <div className="grid gap-5 xl:grid-cols-[1.22fr_.78fr]">
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">Natural-language query</h3>
            <div className="mt-4 flex gap-2">
              <Input
                value={question}
                onChange={e => setQuestion(e.target.value)}
                onKeyDown={e => e.key === "Enter" && ask.mutate({ question })}
              />
              <Button
                disabled={ask.isPending}
                onClick={() => ask.mutate({ question })}
              >
                <Send className="h-4 w-4" />
                Ask
              </Button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {suggestions.map(p => (
                <button
                  key={p}
                  onClick={() => setQuestion(p)}
                  className="rounded-full border border-border px-3 py-1.5 text-xs font-medium text-secondary-foreground"
                >
                  {p}
                </button>
              ))}
            </div>
            {ask.error && (
              <p className="mt-4 text-sm text-destructive">
                {ask.error.message}
              </p>
            )}
            {result && (
              <div className="mt-6 rounded-lg border border-border bg-muted p-5">
                <div className="flex justify-between gap-4">
                  <div>
                    <h4 className="text-base font-medium">
                      {result.plan.title}
                    </h4>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {result.plan.explanation}
                    </p>
                  </div>
                  <p className="text-2xl font-medium">{result.summary.value}</p>
                </div>
                <ResultChart result={result} />
                <div className="mt-5 overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr>
                        {result.columns.map((c: string) => (
                          <th
                            key={c}
                            className="border-b p-2 text-start capitalize"
                          >
                            {c}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {result.rows.map((row: any, i: number) => (
                        <tr key={i}>
                          {result.columns.map((c: string) => (
                            <td key={c} className="border-b p-2">
                              {String(row[c])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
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
