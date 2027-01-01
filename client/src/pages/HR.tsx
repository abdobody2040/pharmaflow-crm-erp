import { PageHeader, badgeTone } from "@/components/Page";
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
} from "@/lib/locale";
import { useAuth } from "@/_core/hooks/useAuth";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { CheckCircle2, Download, FileImage } from "lucide-react";
import { ChangeEvent, FormEvent, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const access = ["admin", "manager", "hr", "rep"];
const reviewers = ["admin", "manager", "hr"];
const today = () => new Date().toISOString().slice(0, 10);

export default function HRPage() {
  const { user } = useAuth();
  const has = useFeatures();
  const utils = trpc.useUtils();
  const { tr } = useLanguage();
  const currency = trpc.company.settings.useQuery().data?.currency;
  const [leave, setLeave] = useState({
    leaveType: "annual" as const,
    startDate: today(),
    endDate: today(),
    reason: "",
  });
  const [expense, setExpense] = useState({
    category: "travel" as const,
    amount: "",
    expenseDate: today(),
    description: "",
    receiptDataUrl: "",
  });
  const [payroll, setPayroll] = useState({
    periodStart: today(),
    periodEnd: today(),
    format: "csv" as "csv" | "xlsx",
  });
  const employees = trpc.hr.employees.list.useQuery(undefined, {
    enabled: !!user && reviewers.includes(user.role),
  });
  const attendance = trpc.hr.attendance.list.useQuery(undefined, {
    enabled: !!user && reviewers.includes(user.role),
  });
  const leaves = trpc.hr.leave.list.useQuery(undefined, {
    enabled: !!user && access.includes(user.role),
  });
  const expenses = trpc.hr.expenses.list.useQuery(undefined, {
    enabled: !!user && access.includes(user.role),
  });
  const checkIn = trpc.hr.attendance.checkIn.useMutation({
    onSuccess: result => {
      toast.success(
        result.eligible
          ? `Attendance recorded${result.distanceMeters !== null ? ` · ${result.distanceMeters}m from territory` : ""}`
          : "Location is outside the assigned attendance geofence"
      );
      utils.hr.attendance.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const leaveSubmit = trpc.hr.leave.submit.useMutation({
    onSuccess: () => {
      toast.success("Leave request submitted");
      setLeave({
        leaveType: "annual",
        startDate: today(),
        endDate: today(),
        reason: "",
      });
      utils.hr.leave.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const leaveReview = trpc.hr.leave.review.useMutation({
    onSuccess: () => utils.hr.leave.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const leaveCancel = trpc.hr.leave.cancel.useMutation({
    onSuccess: () => utils.hr.leave.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const expenseSubmit = trpc.hr.expenses.submit.useMutation({
    onSuccess: () => {
      toast.success("Expense submitted with immutable audit evidence");
      setExpense({
        category: "travel",
        amount: "",
        expenseDate: today(),
        description: "",
        receiptDataUrl: "",
      });
      utils.hr.expenses.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const expenseReview = trpc.hr.expenses.review.useMutation({
    onSuccess: () => utils.hr.expenses.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const expenseReimburse = trpc.hr.expenses.reimburse.useMutation({
    onSuccess: () => utils.hr.expenses.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const employeeUpdate = trpc.hr.employees.update.useMutation({
    onSuccess: () => utils.hr.employees.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const payrollExport = trpc.hr.payroll.export.useMutation({
    onSuccess: result => {
      const bytes =
        result.mimeType === "text/csv"
          ? new Blob([result.content], { type: result.mimeType })
          : new Blob(
              [
                Uint8Array.from(atob(result.content), char =>
                  char.charCodeAt(0)
                ),
              ],
              { type: result.mimeType }
            );
      const link = document.createElement("a");
      link.href = URL.createObjectURL(bytes);
      link.download = result.filename;
      link.click();
      URL.revokeObjectURL(link.href);
      toast.success("Payroll export generated and audited");
    },
    onError: error => toast.error(error.message),
  });
  const receiptFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.type.match(/^image\/(png|jpeg|webp)$/))
      return toast.error("Use PNG, JPEG, or WEBP receipt photos");
    if (file.size > 5 * 1024 * 1024)
      return toast.error("Receipt photo must be 5 MB or smaller");
    const reader = new FileReader();
    reader.onload = () =>
      setExpense(current => ({
        ...current,
        receiptDataUrl: String(reader.result),
      }));
    reader.readAsDataURL(file);
  };
  if (!user || !access.includes(user.role)) return <AccessDenied />;
  const canReview = reviewers.includes(user.role);
  const canPayroll = ["admin", "hr"].includes(user.role);
  return (
    <div className="space-y-6">
      <PageHeader
        title="ERP / HR workspace"
        description="Employee lifecycle workflows with geofence-backed attendance, review controls, receipt evidence, and audited payroll exports."
      />
      <Tabs defaultValue="attendance" className="space-y-5">
        <TabsList className="h-auto flex-wrap justify-start gap-1 bg-muted p-1">
          {canReview && <TabsTrigger value="employees">Employees</TabsTrigger>}
          <TabsTrigger value="attendance">Attendance</TabsTrigger>
          <TabsTrigger value="leave">Leave</TabsTrigger>
          <TabsTrigger value="expenses">Expenses</TabsTrigger>
          {canPayroll && (
            <TabsTrigger value="payroll">Payroll export</TabsTrigger>
          )}
        </TabsList>
        {canReview && (
          <TabsContent value="employees">
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-medium">Employee records</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Manage employee lifecycle status, department, and territory
                  without deleting personnel records.
                </p>
                <div className="mt-4 space-y-3">
                  {employees.data?.length ? (
                    employees.data.map(employee => (
                      <div
                        key={employee.id}
                        className="rounded-lg border border-border p-3"
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <p className="font-medium">
                              {employee.name ?? employee.email}
                            </p>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {employee.role} · employee #{employee.id}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge className={badgeTone(employee.status)}>
                              {employee.status}
                            </Badge>
                            {employee.status === "active" ? (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  employeeUpdate.mutate({
                                    userId: employee.id,
                                    status: "suspended",
                                  })
                                }
                              >
                                Suspend
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                onClick={() =>
                                  employeeUpdate.mutate({
                                    userId: employee.id,
                                    status: "active",
                                  })
                                }
                              >
                                Activate
                              </Button>
                            )}
                          </div>
                        </div>
                        <form
                          className="mt-3 grid gap-2 sm:grid-cols-[1fr_1fr_auto]"
                          onSubmit={(event: FormEvent<HTMLFormElement>) => {
                            event.preventDefault();
                            const values = new FormData(event.currentTarget);
                            employeeUpdate.mutate({
                              userId: employee.id,
                              department:
                                String(values.get("department") ?? "") || null,
                              territory:
                                String(values.get("territory") ?? "") || null,
                            });
                          }}
                        >
                          <Input
                            name="department"
                            defaultValue={employee.department ?? ""}
                            placeholder="Department"
                          />
                          <Input
                            name="territory"
                            defaultValue={employee.territory ?? ""}
                            placeholder="Territory"
                          />
                          <Button
                            size="sm"
                            type="submit"
                            disabled={employeeUpdate.isPending}
                          >
                            Save record
                          </Button>
                        </form>
                      </div>
                    ))
                  ) : (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No employee records are available.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </TabsContent>
        )}
        <TabsContent value="attendance" className="space-y-5">
          <div className="grid gap-5 lg:grid-cols-[.75fr_1.25fr]">
            {has("tracking") && (
              <Card>
                <CardContent className="p-5">
                  <h3 className="text-base font-medium">
                    GPS attendance check-in
                  </h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    The latest active-shift location is evaluated against the
                    assigned territory attendance geofence before a permanent
                    attendance event is recorded.
                  </p>
                  <Button
                    className="mt-5"
                    disabled={checkIn.isPending}
                    onClick={() => checkIn.mutate(undefined)}
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Verify location & check in
                  </Button>
                </CardContent>
              </Card>
            )}
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-medium">Attendance evidence</h3>
                <div className="mt-4 space-y-3">
                  {attendance.data?.length ? (
                    attendance.data.slice(0, 8).map(record => (
                      <div
                        key={record.id}
                        className="flex items-center justify-between rounded-lg border border-border p-3"
                      >
                        <div>
                          <p className="font-medium capitalize">
                            {record.eventType.replace("_", " ")}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatDateTime(record.createdAt)}{" "}
                            {record.distanceMeters !== null
                              ? `· ${record.distanceMeters}m`
                              : ""}
                          </p>
                        </div>
                        <Badge className={badgeTone(record.eventType)}>
                          {record.status}
                        </Badge>
                      </div>
                    ))
                  ) : (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No attendance evidence is available.
                    </p>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>
        <TabsContent
          value="leave"
          className="grid gap-5 lg:grid-cols-[.8fr_1.2fr]"
        >
          <Card>
            <CardContent className="p-5">
              <h3 className="text-base font-medium">Request leave</h3>
              <form
                className="mt-4 space-y-3"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  leaveSubmit.mutate({
                    ...leave,
                    reason: leave.reason || undefined,
                  });
                }}
              >
                <select
                  value={leave.leaveType}
                  onChange={event =>
                    setLeave(current => ({
                      ...current,
                      leaveType: event.target.value as typeof leave.leaveType,
                    }))
                  }
                  className="w-full"
                >
                  <option value="annual">Annual leave</option>
                  <option value="sick">Sick leave</option>
                  <option value="personal">Personal leave</option>
                  <option value="unpaid">Unpaid leave</option>
                  <option value="other">Other</option>
                </select>
                <div className="grid grid-cols-2 gap-3">
                  <Input
                    type="date"
                    value={leave.startDate}
                    onChange={event =>
                      setLeave(current => ({
                        ...current,
                        startDate: event.target.value,
                      }))
                    }
                  />
                  <Input
                    type="date"
                    value={leave.endDate}
                    onChange={event =>
                      setLeave(current => ({
                        ...current,
                        endDate: event.target.value,
                      }))
                    }
                  />
                </div>
                <Textarea
                  value={leave.reason}
                  onChange={event =>
                    setLeave(current => ({
                      ...current,
                      reason: event.target.value,
                    }))
                  }
                  placeholder="Reason (optional)"
                />
                <Button className="w-full" disabled={leaveSubmit.isPending}>
                  Submit request
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <h3 className="text-base font-medium">Leave workflow</h3>
              <div className="mt-4 space-y-3">
                {leaves.data?.length ? (
                  leaves.data.map(request => (
                    <div
                      key={request.id}
                      className="rounded-lg border border-border p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-medium capitalize">
                            {request.leaveType} leave
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatDate(request.startDate)} –{" "}
                            {formatDate(request.endDate)}
                          </p>
                        </div>
                        <Badge className={badgeTone(request.status)}>
                          {request.status}
                        </Badge>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {canReview && request.status === "submitted" && (
                          <>
                            <Button
                              size="sm"
                              onClick={() =>
                                leaveReview.mutate({
                                  id: request.id,
                                  status: "approved",
                                })
                              }
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                leaveReview.mutate({
                                  id: request.id,
                                  status: "rejected",
                                })
                              }
                            >
                              Reject
                            </Button>
                          </>
                        )}
                        {request.employeeUserId === user.id &&
                          ["submitted", "approved"].includes(
                            request.status
                          ) && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                leaveCancel.mutate({ id: request.id })
                              }
                            >
                              Cancel
                            </Button>
                          )}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    No leave requests are available.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        <TabsContent
          value="expenses"
          className="grid gap-5 lg:grid-cols-[.8fr_1.2fr]"
        >
          <Card>
            <CardContent className="p-5">
              <h3 className="text-base font-medium">Submit expense</h3>
              <form
                className="mt-4 space-y-3"
                onSubmit={(event: FormEvent) => {
                  event.preventDefault();
                  expenseSubmit.mutate({
                    category: expense.category,
                    amount: Number(expense.amount),
                    expenseDate: expense.expenseDate,
                    description: expense.description || undefined,
                    receiptDataUrl: expense.receiptDataUrl || undefined,
                  });
                }}
              >
                <div className="grid grid-cols-2 gap-3">
                  <select
                    value={expense.category}
                    onChange={event =>
                      setExpense(current => ({
                        ...current,
                        category: event.target.value as typeof expense.category,
                      }))
                    }
                  >
                    <option value="travel">Travel</option>
                    <option value="lodging">Lodging</option>
                    <option value="meals">Meals</option>
                    <option value="mileage">Mileage</option>
                    <option value="supplies">Supplies</option>
                    <option value="other">Other</option>
                  </select>
                  <Input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={expense.amount}
                    onChange={event =>
                      setExpense(current => ({
                        ...current,
                        amount: event.target.value,
                      }))
                    }
                    placeholder={`${tr("Amount")} (${currency ?? ""})`}
                    required
                  />
                </div>
                <Input
                  type="date"
                  value={expense.expenseDate}
                  onChange={event =>
                    setExpense(current => ({
                      ...current,
                      expenseDate: event.target.value,
                    }))
                  }
                />
                <Textarea
                  value={expense.description}
                  onChange={event =>
                    setExpense(current => ({
                      ...current,
                      description: event.target.value,
                    }))
                  }
                  placeholder="Expense description"
                />
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed p-3 text-sm text-secondary-foreground">
                  <FileImage className="h-4 w-4" />
                  {expense.receiptDataUrl
                    ? "Receipt attached"
                    : "Attach receipt photo (optional)"}
                  <input
                    className="hidden"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    onChange={receiptFile}
                  />
                </label>
                <Button className="w-full" disabled={expenseSubmit.isPending}>
                  Submit expense
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardContent className="p-5">
              <h3 className="text-base font-medium">Expense approvals</h3>
              <div className="mt-4 space-y-3">
                {expenses.data?.length ? (
                  expenses.data.map(report => (
                    <div
                      key={report.id}
                      className="rounded-lg border border-border p-3"
                    >
                      <div className="flex items-start justify-between">
                        <div>
                          <p className="font-medium capitalize">
                            {report.category} ·{" "}
                            {formatCurrency(report.amount, report.currency)}
                          </p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {formatDate(report.expenseDate)}{" "}
                            {report.receiptUrl && (
                              <a
                                className="text-primary underline"
                                href={report.receiptUrl}
                                target="_blank"
                                rel="noreferrer"
                              >
                                {tr("Open receipt")}
                              </a>
                            )}
                          </p>
                        </div>
                        <Badge className={badgeTone(report.status)}>
                          {report.status}
                        </Badge>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-2">
                        {canReview && report.status === "submitted" && (
                          <>
                            <Button
                              size="sm"
                              onClick={() =>
                                expenseReview.mutate({
                                  id: report.id,
                                  status: "approved",
                                })
                              }
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                expenseReview.mutate({
                                  id: report.id,
                                  status: "rejected",
                                })
                              }
                            >
                              Reject
                            </Button>
                          </>
                        )}
                        {canReview && report.status === "approved" && (
                          <Button
                            size="sm"
                            onClick={() =>
                              expenseReimburse.mutate({ id: report.id })
                            }
                          >
                            Mark reimbursed
                          </Button>
                        )}
                      </div>
                    </div>
                  ))
                ) : (
                  <p className="py-8 text-center text-sm text-muted-foreground">
                    No expense reports are available.
                  </p>
                )}
              </div>
            </CardContent>
          </Card>
        </TabsContent>
        {canPayroll && (
          <TabsContent value="payroll">
            <Card>
              <CardContent className="p-5">
                <h3 className="text-base font-medium">Payroll export</h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  Exports active employees, approved leave requests, and
                  approved expense totals for the selected period. Every export
                  is recorded in the immutable audit chain.
                </p>
                <form
                  className="mt-5 grid gap-3 sm:grid-cols-4"
                  onSubmit={(event: FormEvent) => {
                    event.preventDefault();
                    payrollExport.mutate(payroll);
                  }}
                >
                  <Input
                    type="date"
                    value={payroll.periodStart}
                    onChange={event =>
                      setPayroll(current => ({
                        ...current,
                        periodStart: event.target.value,
                      }))
                    }
                  />
                  <Input
                    type="date"
                    value={payroll.periodEnd}
                    onChange={event =>
                      setPayroll(current => ({
                        ...current,
                        periodEnd: event.target.value,
                      }))
                    }
                  />
                  <select
                    value={payroll.format}
                    onChange={event =>
                      setPayroll(current => ({
                        ...current,
                        format: event.target.value as "csv" | "xlsx",
                      }))
                    }
                  >
                    <option value="csv">CSV</option>
                    <option value="xlsx">XLSX</option>
                  </select>
                  <Button disabled={payrollExport.isPending}>
                    <Download className="h-4 w-4" />
                    Generate export
                  </Button>
                </form>
              </CardContent>
            </Card>
          </TabsContent>
        )}
      </Tabs>
    </div>
  );
}
