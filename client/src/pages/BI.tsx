import { DoseStrip, PageHeader, Stat } from "@/components/Page";
import { useEffect, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, FileText, LoaderCircle } from "lucide-react";
import { formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { useAuth } from "@/_core/hooks/useAuth";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

type BiView = "rep" | "manager" | "fleet" | "exec";

export default function BI() {
  const { user } = useAuth();
  const has = useFeatures();
  const allowed: BiView[] =
    user?.role === "rep"
      ? ["rep"]
      : user?.role === "exec"
        ? ["exec"]
        : has("tracking")
          ? ["manager", "fleet", "exec", "rep"]
          : ["manager", "exec", "rep"];
  const [view, setView] = useState<BiView>("manager");
  useEffect(() => {
    setView(
      user?.role === "rep" ? "rep" : user?.role === "exec" ? "exec" : "manager"
    );
  }, [user?.role]);
  const dashboard = trpc.bi.dashboard.useQuery({ view });
  const exportReport = trpc.bi.export.useMutation({
    onSuccess: file => {
      const link = document.createElement("a");
      link.href = `data:${file.mimeType};base64,${file.base64}`;
      link.download = file.filename;
      link.click();
    },
  });
  const data = dashboard.data;
  const rowKeys = Object.keys(data?.rows?.[0] ?? {});
  const managerRows = view === "manager" ? (data?.rows ?? []) : [];

  return (
    <div className="space-y-6">
      <PageHeader
        title={data?.title ?? "Role-based dashboard"}
        description="Tenant-scoped coverage, operations, and KPI reporting."
        actions={
          <>
            {" "}
            <Select
              value={view}
              onValueChange={value => setView(value as BiView)}
            >
              <SelectTrigger className="w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {allowed.map(item => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              disabled={exportReport.isPending || dashboard.isLoading}
              onClick={() => exportReport.mutate({ view, format: "xlsx" })}
            >
              {exportReport.isPending ? (
                <LoaderCircle className="h-4 w-4 animate-spin" />
              ) : (
                <Download className="h-4 w-4" />
              )}
              XLSX
            </Button>
            <Button
              disabled={exportReport.isPending || dashboard.isLoading}
              variant="outline"
              onClick={() => exportReport.mutate({ view, format: "pdf" })}
            >
              <FileText className="h-4 w-4" />
              PDF
            </Button>
          </>
        }
      />

      {dashboard.error && (
        <p className="rounded-lg border border-destructive/25 bg-danger-soft p-3 text-sm text-destructive">
          Unable to load this permitted BI view: {dashboard.error.message}
        </p>
      )}
      {exportReport.error && (
        <p className="rounded-lg border border-destructive/25 bg-danger-soft p-3 text-sm text-destructive">
          Report export could not be completed: {exportReport.error.message}
        </p>
      )}
      {dashboard.isLoading ? (
        <div className="grid gap-4 md:grid-cols-3">
          {[1, 2, 3].map(item => (
            <Card key={item}>
              <CardContent className="h-28 bg-muted p-5" />
            </Card>
          ))}
        </div>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-3">
            {data?.kpis.map(kpi => (
              <Stat
                key={`${kpi.label}${kpi.unit ?? ""}`}
                label={kpi.label}
                value={`${formatNumber(kpi.value)}${kpi.unit ?? ""}`}
              />
            ))}
          </div>
          {view === "manager" && (
            <Card>
              <CardContent className="p-5">
                <div>
                  <h3 className="text-base font-medium">
                    Target achievement by representative
                  </h3>
                </div>
                {managerRows.length ? (
                  <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {managerRows.map((row, index) => {
                      const achievement = Number(row.achievement ?? 0);
                      return (
                        <div
                          key={`${row.rep}-${index}`}
                          className="rounded-lg border border-border bg-card p-4"
                        >
                          <div className="flex items-center justify-between gap-3">
                            <span className="font-medium text-foreground">
                              {row.rep}
                            </span>
                            <span className="text-sm font-medium text-secondary-foreground">
                              {achievement}%
                            </span>
                          </div>
                          <DoseStrip
                            className="mt-3"
                            done={Number(row.visits)}
                            total={Number(row.planned)}
                          />
                          <p className="mt-3 text-xs text-muted-foreground">
                            {row.visits} completed of {row.planned} planned
                            calls
                          </p>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="mt-5 rounded-lg bg-muted p-5 text-sm text-muted-foreground">
                    No team call-plan data is available for this reporting
                    period.
                  </p>
                )}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardContent className="p-5">
              <h3 className="text-base font-medium">Performance detail</h3>
              {data?.rows.length ? (
                <>
                  <div className="mt-5 h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.rows}>
                        <CartesianGrid
                          vertical={false}
                          stroke="var(--border)"
                        />
                        <XAxis
                          dataKey={rowKeys[0]}
                          tickLine={false}
                          axisLine={false}
                          tick={{
                            fontSize: 12,
                            fill: "var(--muted-foreground)",
                          }}
                        />
                        <YAxis
                          width={32}
                          tickLine={false}
                          axisLine={false}
                          allowDecimals={false}
                          tick={{
                            fontSize: 12,
                            fill: "var(--muted-foreground)",
                          }}
                        />
                        <Tooltip cursor={{ fill: "var(--muted)" }} />
                        <Bar
                          dataKey={rowKeys[1]}
                          fill="var(--primary)"
                          maxBarSize={48}
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="mt-5 overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr>
                          {rowKeys.map(key => (
                            <th
                              key={key}
                              className="border-b p-2 text-start font-medium text-muted-foreground"
                            >
                              {key}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {data.rows.map((row, index) => (
                          <tr key={index}>
                            {rowKeys.map(key => (
                              <td key={key} className="border-b p-2">
                                {row[key]}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="mt-5 rounded-lg bg-muted p-5 text-sm text-muted-foreground">
                  No permitted data is available for this reporting view yet.
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
