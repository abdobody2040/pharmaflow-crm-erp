import { PageHeader } from "@/components/Page";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { Field } from "@/components/FormField";
import { AiNoteCheck, RemarkList } from "@/components/NoteRemarks";
import { Name } from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDateTime } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { AccessDenied } from "./Tenants";

const readers = ["admin", "manager", "rep", "exec"];
const signers = ["admin", "manager", "rep"];

function SignForm({
  visitId,
  own,
  onDone,
}: {
  visitId: string;
  own: boolean;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const sign = trpc.visitRecords.sign.useMutation({
    onSuccess: async () => {
      toast.success(tr("Visit signed."));
      await utils.visitRecords.invalidate();
      await utils.compliance.signatures.invalidate();
      onDone();
    },
    onError: error => toast.error(tr(error.message)),
  });
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password"));
    sign.mutate({ visitId, password });
  };
  return (
    <form onSubmit={submit} className="grid min-w-64 gap-3">
      <p className="font-medium">
        {tr(
          own
            ? "I made this visit and confirm that this record is correct."
            : "I reviewed this visit record."
        )}
      </p>
      <Field label="Your password">
        <Input
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </Field>
      <p className="text-xs text-muted-foreground">
        {tr("A signature cannot be removed.")}
      </p>
      <div className="flex gap-2">
        <Button size="sm" disabled={sign.isPending}>
          {tr("Sign")}
        </Button>
        <Button size="sm" type="button" variant="outline" onClick={onDone}>
          {tr("Cancel")}
        </Button>
      </div>
    </form>
  );
}

export default function VisitRecordsPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const [signing, setSigning] = useState<string | null>(null);
  const [unsignedOnly, setUnsignedOnly] = useState(false);
  const [remarksOnly, setRemarksOnly] = useState(false);
  const checked = useFeatures()("noteCheck");
  const allowed = !!user && readers.includes(user.role);
  const visits = trpc.visitRecords.list.useQuery(undefined, {
    enabled: allowed,
  });
  if (!allowed) return <AccessDenied />;
  const canSign = signers.includes(user.role);
  const signedByMe = (visit: NonNullable<typeof visits.data>[number]) =>
    visit.signatures.some(row => row.signerUserId === user.id);
  const shown = (visits.data ?? []).filter(
    visit =>
      (!unsignedOnly || (!signedByMe(visit) && !visit.corrected)) &&
      (!remarksOnly || (visit.remarks.length > 0 && !visit.corrected))
  );
  return (
    <section className="space-y-6">
      <PageHeader
        title={tr("Visit logs")}
        description={tr(
          "Recorded visits cannot be edited. The representative signs the visit, then the manager signs that it was reviewed."
        )}
      />
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {canSign && (
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={unsignedOnly}
              onChange={event => setUnsignedOnly(event.target.checked)}
            />
            {tr("Only visits waiting for my signature")}
          </label>
        )}
        {checked && (
          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={remarksOnly}
              onChange={event => setRemarksOnly(event.target.checked)}
            />
            {tr("Only visits with remarks")}
          </label>
        )}
      </div>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full min-w-[720px] text-start text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                {["Customer", "Representative", "Date", "Signatures", ""].map(
                  (header, index) => (
                    <th key={index} className="px-4 py-3 text-start">
                      {tr(header)}
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {shown.map(visit => (
                <tr key={visit.id} className="align-top">
                  <td className="max-w-xs px-4 py-3">
                    <Name>
                      <b>{visit.accountName}</b>
                      <span className="block text-xs text-muted-foreground">
                        {visit.objective}
                      </span>
                      {!!visit.samples.length && (
                        <span className="mt-1 block text-xs">
                          {tr("Samples")}:{" "}
                          {visit.samples
                            .map(row => `${row.productName} × ${row.quantity}`)
                            .join(" · ")}
                          <span className="block text-muted-foreground">
                            {visit.samplesSignedBy
                              ? `${tr("Received by")} ${visit.samplesSignedBy}`
                              : tr("Samples not signed for")}
                          </span>
                        </span>
                      )}
                    </Name>
                    {checked && (
                      <div className="mt-3 grid gap-3">
                        <RemarkList remarks={visit.remarks} />
                        {user.role !== "exec" && (
                          <AiNoteCheck request={{ visitId: visit.id }} />
                        )}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <Name>{visit.repName}</Name>
                  </td>
                  <td className="px-4 py-3">
                    {formatDateTime(visit.occurredAt)}
                  </td>
                  <td className="px-4 py-3">
                    {visit.signatures.length
                      ? visit.signatures.map((row, index) => (
                          <p key={index}>
                            {tr(
                              row.meaning === "authorship"
                                ? "Signed by"
                                : "Reviewed by"
                            )}{" "}
                            <Name>{row.signerName}</Name>
                            <span className="block text-xs text-muted-foreground">
                              {formatDateTime(row.signedAt)}
                            </span>
                          </p>
                        ))
                      : tr("Not signed")}
                    {visit.corrected && (
                      <p className="text-xs text-warning">
                        {tr("Corrected by a newer record")}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {canSign &&
                      !visit.corrected &&
                      !signedByMe(visit) &&
                      (signing === visit.id ? (
                        <SignForm
                          visitId={visit.id}
                          own={visit.repUserId === user.id}
                          onDone={() => setSigning(null)}
                        />
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setSigning(visit.id)}
                        >
                          {tr(
                            visit.repUserId === user.id
                              ? "Sign visit"
                              : "Sign review"
                          )}
                        </Button>
                      ))}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {visits.data && !shown.length && (
            <p className="p-10 text-center text-sm text-muted-foreground">
              {tr(
                remarksOnly
                  ? "No visits with remarks."
                  : unsignedOnly
                    ? "No visits are waiting for your signature."
                    : "No visits recorded yet."
              )}
            </p>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
