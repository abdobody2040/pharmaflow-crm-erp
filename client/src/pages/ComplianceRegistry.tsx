import { PageHeader, badgeTone } from "@/components/Page";
import { formatDate, formatDateTime } from "@/lib/locale";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { trpc } from "@/lib/trpc";
import { AccessDenied } from "./Tenants";

type SampleRow = {
  id: string;
  productName: string;
  lotNumber: string;
  transactionType: string;
  quantity: string;
  expiryDate: Date;
  status: string;
};
type SignatureRow = {
  id: string;
  subjectType: string;
  subjectId: string;
  signerName: string | null;
  accountName: string | null;
  meaning: string;
  signedAt: Date;
  status: string;
};
export default function SignatureRegistry() {
  const { user } = useAuth();
  const allowed = !!user && ["admin", "manager", "exec"].includes(user.role);
  const signatures = trpc.compliance.signatures.list.useQuery(undefined, {
    enabled: allowed,
  });
  if (!allowed) return <AccessDenied />;
  return (
    <div className="space-y-6">
      <PageHeader
        title="E-signatures"
        description="Signature meaning, signer, subject reference, and intent are preserved in append-only evidence."
      />
      <Card className="overflow-hidden border-border bg-card">
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <SignatureTable
              records={signatures.data}
              loading={signatures.isLoading}
            />
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
function TableHead({ children }: { children: React.ReactNode }) {
  return (
    <thead className="bg-muted text-xs font-medium text-muted-foreground">
      <tr>{children}</tr>
    </thead>
  );
}
function Empty({
  colSpan,
  loading,
  text,
}: {
  colSpan: number;
  loading: boolean;
  text: string;
}) {
  return (
    <tr>
      <td
        colSpan={colSpan}
        className="px-6 py-14 text-center text-sm text-muted-foreground"
      >
        {loading ? "Reading immutable registry…" : text}
      </td>
    </tr>
  );
}
export function SampleTable({
  records,
  loading,
}: {
  records: SampleRow[] | undefined;
  loading: boolean;
}) {
  return (
    <table className="w-full min-w-[780px] text-start">
      <TableHead>
        <th className="px-6 py-4">Product / lot</th>
        <th className="px-4 py-4">Type</th>
        <th className="px-4 py-4">Quantity</th>
        <th className="px-4 py-4">Expiry</th>
        <th className="px-6 py-4">Status</th>
      </TableHead>
      <tbody className="divide-y divide-border">
        {!records?.length ? (
          <Empty
            colSpan={5}
            loading={loading}
            text="No sample chain-of-custody evidence has been recorded for this tenant."
          />
        ) : (
          records.map(record => (
            <tr key={record.id}>
              <td className="px-6 py-4">
                <p className="text-sm font-medium text-secondary-foreground">
                  {record.productName}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Lot {record.lotNumber}
                </p>
              </td>
              <td className="px-4 py-4 text-sm capitalize text-secondary-foreground">
                {record.transactionType}
              </td>
              <td className="px-4 py-4 text-sm text-secondary-foreground">
                {record.quantity}
              </td>
              <td className="px-4 py-4 text-sm text-secondary-foreground">
                {formatDate(record.expiryDate)}
              </td>
              <td className="px-6 py-4">
                <ImmutableStatus status={record.status} />
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}
function SignatureTable({
  records,
  loading,
}: {
  records: SignatureRow[] | undefined;
  loading: boolean;
}) {
  return (
    <table className="w-full min-w-[780px] text-start">
      <TableHead>
        <th className="px-6 py-4">Subject</th>
        <th className="px-4 py-4">Signer</th>
        <th className="px-4 py-4">Meaning</th>
        <th className="px-4 py-4">Signed</th>
        <th className="px-6 py-4">Status</th>
      </TableHead>
      <tbody className="divide-y divide-border">
        {!records?.length ? (
          <Empty
            colSpan={5}
            loading={loading}
            text="No electronic signatures have been recorded for this tenant."
          />
        ) : (
          records.map(record => (
            <tr key={record.id}>
              <td className="px-6 py-4">
                <p className="text-sm font-medium capitalize text-secondary-foreground">
                  {record.accountName ?? record.subjectType}
                </p>
                <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {record.subjectId.slice(0, 12)}…
                </p>
              </td>
              <td className="px-4 py-4 text-sm text-secondary-foreground">
                {record.signerName}
              </td>
              <td className="px-4 py-4 text-sm capitalize text-secondary-foreground">
                {record.meaning}
              </td>
              <td className="px-4 py-4 text-sm text-secondary-foreground">
                {formatDateTime(record.signedAt)}
              </td>
              <td className="px-6 py-4">
                <ImmutableStatus status={record.status} />
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  );
}
function ImmutableStatus({ status }: { status: string }) {
  return <Badge className={`capitalize ${badgeTone(status)}`}>{status}</Badge>;
}
