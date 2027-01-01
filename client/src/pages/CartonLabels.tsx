import { useEffect, useState } from "react";
import { useParams } from "wouter";
import { useAuth } from "@/_core/hooks/useAuth";
import { Code, useMessage } from "@/components/traceability/parts";
import { Name } from "@/components/sales/parts";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatNumber } from "@/lib/locale";
import { trpc } from "@/lib/trpc";

function Barcode({ sscc }: { sscc: string }) {
  const [image, setImage] = useState("");
  useEffect(() => {
    let current = true;
    // Loaded only for printing: the library is large.
    void import("bwip-js/browser").then(({ toSVG }) => {
      const svg = toSVG({
        bcid: "gs1-128",
        text: `(00)${sscc}`,
        height: 25,
        includetext: false,
      });
      if (current) setImage(`data:image/svg+xml,${encodeURIComponent(svg)}`);
    });
    return () => {
      current = false;
    };
  }, [sscc]);
  return image ? (
    <img src={image} alt={`SSCC ${sscc}`} className="mx-auto w-full max-w-md" />
  ) : (
    <div className="h-24" />
  );
}

/** Rendered without the app menu, so the browser prints only the labels, one on a page. */
export default function CartonLabelsPage() {
  const { id = "" } = useParams<{ id: string }>();
  const { user } = useAuth();
  const { tr } = useLanguage();
  const translate = useMessage();
  const labels = trpc.traceability.lists.labels.useQuery(
    { id },
    { enabled: !!user, retry: false }
  );
  if (!labels.data)
    return (
      <p className="p-10 text-center text-muted-foreground">
        {labels.error ? translate(labels.error.message) : tr("Loading…")}
      </p>
    );
  return (
    <main className="mx-auto max-w-2xl space-y-6 p-6 print:max-w-none print:p-0">
      <div className="flex gap-2 print:hidden">
        <Button
          disabled={!labels.data.length}
          onClick={() => window.print()}
        >
          {tr("Print labels")}
        </Button>
        <Button variant="outline" onClick={() => window.history.back()}>
          {tr("Back")}
        </Button>
      </div>
      {!labels.data.length && <p>{tr("This list has no cartons.")}</p>}
      {labels.data.map(label => (
        // White in every theme, because scanners need dark bars on a light label.
        <section
          key={label.sscc}
          dir="ltr"
          className="break-inside-avoid break-after-page space-y-4 rounded-lg border bg-white p-6 text-black"
        >
          {label.lots.map((lot, index) => (
            <p key={index} className="text-sm">
              <b className="text-base font-medium">
                <Name>{lot.productName}</Name>
              </b>
              <br />
              LOT <Code>{lot.lotNumber}</Code> · EXP{" "}
              <Code>{lot.expiryDate}</Code> · QTY {formatNumber(lot.quantity)}
            </p>
          ))}
          <Barcode sscc={label.sscc} />
          <p className="text-center text-lg">
            <Code>(00) {label.sscc}</Code>
          </p>
        </section>
      ))}
    </main>
  );
}
