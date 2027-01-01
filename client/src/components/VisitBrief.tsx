import type { ReactNode } from "react";
import { useFeatures } from "@/_core/hooks/useFeatures";
import { useAiReady } from "@/components/NoteRemarks";
import { Name } from "@/components/OperationsParts";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatCurrency, formatDate, formatNumber } from "@/lib/locale";
import { trpc, type RouterOutputs } from "@/lib/trpc";

type Brief = RouterOutputs["ai"]["brief"]["get"];

const Part = ({ title, children }: { title: string; children: ReactNode }) => (
  <div>
    <h4 className="text-xs text-muted-foreground">{title}</h4>
    <div className="mt-1 grid gap-1 text-sm">{children}</div>
  </div>
);

function Written({ accountId }: { accountId: string }) {
  const { tr, language } = useLanguage();
  const write = trpc.ai.brief.write.useMutation();
  const list = (title: string, items: string[]) =>
    items.length > 0 && (
      <Part title={tr(title)}>
        <ul className="list-disc ps-5" dir="auto">
          {items.map((item, index) => (
            <li key={index}>
              <Name>{item}</Name>
            </li>
          ))}
        </ul>
      </Part>
    );
  return (
    <div className="grid justify-items-start gap-3 border-t pt-4">
      {write.data && (
        <div className="grid gap-3" data-testid="ai-brief">
          <p className="text-sm leading-6" dir="auto">
            <Name>{write.data.summary}</Name>
          </p>
          {list("Points to raise", write.data.talkingPoints)}
          {list("Questions to ask", write.data.questions)}
          <p className="text-xs text-muted-foreground">
            {tr(
              "Written by AI from the records above. Check it before you rely on it."
            )}
          </p>
        </div>
      )}
      {write.error && (
        <p role="alert" className="text-sm text-destructive">
          {tr(write.error.message)}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={write.isPending}
        onClick={() => write.mutate({ accountId, language })}
      >
        {tr(
          write.isPending
            ? "Writing…"
            : write.data
              ? "Write it again"
              : "Suggest talking points with AI"
        )}
      </Button>
    </div>
  );
}

/** What to know before walking in, from the company's own records. */
export default function VisitBrief({ accountId }: { accountId: string }) {
  const has = useFeatures();
  const { tr } = useLanguage();
  const aiReady = useAiReady().brief;
  const brief = trpc.ai.brief.get.useQuery(
    { accountId },
    { enabled: has("visitBrief") }
  );
  if (!has("visitBrief")) return null;
  const money = (amounts: Array<{ amount: string; currency: string }>) =>
    amounts.map(row => formatCurrency(row.amount, row.currency)).join(" + ");
  const count = (text: string, value: number) =>
    tr(text).replace("{count}", formatNumber(value));
  const reminder = (item: Brief["reminders"][number]) => {
    switch (item.code) {
      case "first_visit":
        return tr("This is the first recorded visit to this customer.");
      case "next_step":
        return `${tr("Agreed last time:")} ${item.text}`;
      case "long_gap":
        return count("Last visited {count} days ago.", item.days);
      case "overdue":
        return `${tr("Late payments:")} ${money(item.amounts)}`;
      case "stopped_buying":
        return count("Last invoice was {count} days ago.", item.days);
    }
  };
  const data = brief.data;
  return (
    <section
      data-testid="visit-brief"
      aria-busy={brief.isLoading}
      className="grid gap-4 rounded-lg border p-4"
    >
      <h3 className="text-sm font-medium">{tr("Before the visit")}</h3>
      {brief.error && (
        <p role="alert" className="text-sm text-destructive">
          {tr(brief.error.message)}
        </p>
      )}
      {brief.isLoading && (
        <p className="text-sm text-muted-foreground">{tr("Loading…")}</p>
      )}
      {data && (
        <>
          {data.reminders.length > 0 && (
            <ul className="grid gap-1.5 text-sm">
              {data.reminders.map(item => (
                <li key={item.code} dir="auto" className="text-start">
                  <Name>{reminder(item)}</Name>
                </li>
              ))}
            </ul>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            {data.planned?.objective && (
              <Part title={tr("Planned objective")}>
                <p dir="auto">
                  <Name>{data.planned.objective}</Name>
                </p>
              </Part>
            )}
            {data.contacts.length > 0 && (
              <Part title={tr("People there")}>
                {data.contacts.map((row, index) => (
                  <p key={index}>
                    <Name>
                      {row.name}
                      {row.title && (
                        <span className="text-muted-foreground">
                          {" "}
                          · {row.title}
                        </span>
                      )}
                    </Name>
                  </p>
                ))}
              </Part>
            )}
            {data.samples.length > 0 && (
              <Part title={tr("Samples given in 90 days")}>
                {data.samples.map(row => (
                  <p key={row.product}>
                    <Name>
                      {row.product} × {formatNumber(row.quantity)}
                    </Name>
                  </p>
                ))}
              </Part>
            )}
            {data.sales && data.sales.bought.length > 0 && (
              <Part title={tr("Bought in 180 days")}>
                {data.sales.bought.map(row => (
                  <p key={row.product}>
                    <Name>
                      {row.product} × {formatNumber(row.quantity)}
                    </Name>
                  </p>
                ))}
              </Part>
            )}
            {data.sales && data.sales.owed.length > 0 && (
              <Part title={tr("Owed now")}>
                <p className="tabular-nums">{money(data.sales.owed)}</p>
              </Part>
            )}
            {data.opportunities.length > 0 && (
              <Part title={tr("Open opportunities")}>
                {data.opportunities.map((row, index) => (
                  <p key={index}>
                    <Name>{row.name}</Name>{" "}
                    <span className="text-muted-foreground">
                      · {tr(row.stage)}
                    </span>
                  </p>
                ))}
              </Part>
            )}
          </div>
          {data.visits.length > 0 && (
            <Part
              title={count(
                "Last visits ({count} in the last year)",
                data.visitsThisYear
              )}
            >
              <ul className="divide-y">
                {data.visits.map((visit, index) => (
                  <li key={index} className="py-2 first:pt-0 last:pb-0">
                    <p className="text-xs text-muted-foreground">
                      {formatDate(visit.at)} · <Name>{visit.rep}</Name>
                    </p>
                    <p dir="auto" className="mt-0.5">
                      <Name>{visit.objective}</Name>
                    </p>
                    {visit.products.length > 0 && (
                      <p className="text-xs text-muted-foreground">
                        <Name>{visit.products.join(" · ")}</Name>
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            </Part>
          )}
          {aiReady && <Written key={accountId} accountId={accountId} />}
        </>
      )}
    </section>
  );
}
