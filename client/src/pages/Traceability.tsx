import { PageHeader } from "@/components/Page";
import { Lists } from "@/components/traceability/Lists";
import { Differences, Lookup } from "@/components/traceability/Lookup";
import { Recalls } from "@/components/traceability/Recalls";
import { Reports } from "@/components/traceability/Reports";
import { Scan } from "@/components/traceability/Scan";
import { Setup } from "@/components/traceability/Setup";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/_core/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";

export default function TraceabilityPage() {
  const { tr } = useLanguage();
  const { user } = useAuth();
  const canManage = user?.role === "admin" || user?.role === "manager";
  const tabs = [
    ...(canManage
      ? [{ id: "scan", title: "Scan", content: <Scan /> }]
      : []),
    { id: "lookup", title: "Look up a code", content: <Lookup /> },
    {
      id: "lists",
      title: "Code lists",
      content: <Lists canManage={canManage} />,
    },
    {
      id: "recalls",
      title: "Recalls",
      content: <Recalls canManage={canManage} />,
    },
    {
      id: "reports",
      title: "Drug authority files",
      content: <Reports canManage={canManage} />,
    },
    { id: "differences", title: "Stock check", content: <Differences /> },
    ...(canManage
      ? [{ id: "setup", title: "Setup", content: <Setup /> }]
      : []),
  ];
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Barcodes and drug tracking")}
        description={tr(
          "Follow each pack by its serial number, from the supplier to the customer, and prepare the drug authority's files."
        )}
      />
      {user && (
        <Tabs defaultValue={tabs[0].id}>
          <TabsList className="flex h-auto flex-wrap">
            {tabs.map(tab => (
              <TabsTrigger key={tab.id} value={tab.id}>
                {tr(tab.title)}
              </TabsTrigger>
            ))}
          </TabsList>
          {tabs.map(tab => (
            <TabsContent key={tab.id} value={tab.id} className="mt-5">
              {tab.content}
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  );
}
