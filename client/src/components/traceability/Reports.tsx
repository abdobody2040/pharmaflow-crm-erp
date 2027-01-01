import { useState } from "react";
import { toast } from "sonner";
import { badgeTone } from "@/components/Page";
import { DataTable, Name } from "@/components/sales/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDateTime, formatNumber } from "@/lib/locale";
import { RouterOutputs, trpc } from "@/lib/trpc";
import { eventKinds, saveFile, useMessage, useTraceSaved } from "./parts";

type Event = RouterOutputs["traceability"]["reports"]["list"][number];
const inCsv = (event: Event) =>
  event.kind === "commissioning" || event.kind === "packing";
const inXml = (event: Event) =>
  inCsv(event) || event.kind === "shipping" || event.kind === "receiving";

/** What the drug authority must be told, and the files that its system takes. */
export function Reports({ canManage }: { canManage: boolean }) {
  const { tr } = useLanguage();
  const translate = useMessage();
  const saved = useTraceSaved();
  const utils = trpc.useUtils();
  const events = trpc.traceability.reports.list.useQuery();
  const [chosen, setChosen] = useState<string[]>([]);
  const mark = trpc.traceability.reports.mark.useMutation(saved("Saved."));
  const rows = events.data ?? [];
  const picked = rows.filter(row => chosen.includes(row.id));
  const file = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (error) {
      toast.error(translate((error as Error).message));
    }
  };
  const csv = () =>
    file(async () =>
      saveFile(
        `eptts-${picked.map(row => row.eventNumber).join("-")}.csv`,
        await utils.traceability.reports.csv.fetch(
          { ids: chosen },
          { staleTime: 0 }
        ),
        "text/csv"
      )
    );
  const xml = (event: Event) =>
    file(async () =>
      saveFile(
        `epcis-${event.eventNumber}.xml`,
        await utils.traceability.reports.xml.fetch(
          { id: event.id },
          { staleTime: 0 }
        ),
        "application/xml"
      )
    );
  return (
    <div className="space-y-4">
      <p className="max-w-3xl text-sm text-muted-foreground">
        {tr(
          "Download the file, upload it on the drug authority's system, then mark it as sent. CSV holds new codes and packing together; XML holds one record."
        )}
      </p>
      {canManage && (
        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!picked.length || !picked.every(inCsv)}
            onClick={() => void csv()}
          >
            {tr("Download CSV")}
          </Button>
          <Button
            variant="outline"
            disabled={!picked.length || mark.isPending}
            onClick={() =>
              mark.mutate(
                { ids: chosen, reported: true },
                { onSuccess: () => setChosen([]) }
              )
            }
          >
            {tr("Mark as sent")}
          </Button>
        </div>
      )}
      <DataTable
        headers={["", "Record", "Where", "Packs", "Status", ""]}
        empty={events.data?.length === 0 && "Nothing to report yet."}
      >
        {rows.map(event => (
          <tr key={event.id}>
            <td className="px-4 py-3">
              {canManage && !event.reportedAt && (
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary"
                  aria-label={`${tr("Record")} #${event.eventNumber}`}
                  checked={chosen.includes(event.id)}
                  onChange={change =>
                    setChosen(current =>
                      change.target.checked
                        ? [...current, event.id]
                        : current.filter(id => id !== event.id)
                    )
                  }
                />
              )}
            </td>
            <td className="px-4 py-3 font-medium">
              #{event.eventNumber} · {tr(eventKinds[event.kind])}
              <p className="text-xs font-normal text-muted-foreground">
                {formatDateTime(event.occurredAt)}
              </p>
            </td>
            <td className="px-4 py-3">
              <Name>{event.siteName}</Name>
              {(event.toSiteName || event.accountName) && (
                <p className="text-xs text-muted-foreground">
                  {tr(event.kind === "return" ? "From" : "To")}{" "}
                  <Name>{event.toSiteName ?? event.accountName}</Name>
                </p>
              )}
            </td>
            <td className="px-4 py-3">{formatNumber(event.packCount)}</td>
            <td className="px-4 py-3">
              <Badge
                className={badgeTone(event.reportedAt ? "active" : "pending")}
              >
                {tr(event.reportedAt ? "Sent" : "Not sent")}
              </Badge>
            </td>
            <td className="px-4 py-3 text-end">
              {canManage &&
                (inXml(event) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void xml(event)}
                  >
                    XML
                  </Button>
                ) : (
                  <span className="text-xs text-muted-foreground">
                    {tr("Record it by hand on the authority's system")}
                  </span>
                ))}
            </td>
          </tr>
        ))}
      </DataTable>
    </div>
  );
}
