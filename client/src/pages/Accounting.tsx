import { useAuth } from "@/_core/hooks/useAuth";
import { Bank } from "@/components/accounting/Bank";
import { Chart } from "@/components/accounting/Chart";
import { Cheques } from "@/components/accounting/Cheques";
import { Journal } from "@/components/accounting/Journal";
import { AccountingOverview } from "@/components/accounting/Overview";
import { Reports } from "@/components/accounting/Reports";
import { PageHeader } from "@/components/Page";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { AccessDenied } from "./Tenants";

const readers = ["admin", "accountant", "exec"];

export default function AccountingPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  const currency = trpc.company.settings.useQuery().data?.currency ?? "EGP";
  if (!user || !readers.includes(user.role)) return <AccessDenied />;
  const { role } = user;
  const tabs = [
    {
      name: "Money now",
      content: <AccountingOverview role={role} />,
    },
    { name: "Cheques", content: <Cheques role={role} /> },
    { name: "Bank statements", content: <Bank role={role} /> },
    { name: "Reports", content: <Reports /> },
    { name: "Journal", content: <Journal role={role} /> },
    {
      name: "Chart of accounts",
      content: <Chart role={role} currency={currency} />,
    },
  ];
  return (
    <section className="space-y-5">
      <PageHeader
        title={tr("Accounts & Banks")}
        description={tr(
          "Sales, purchases, payments and stock enter the accounts by themselves."
        )}
      />
      <Tabs defaultValue="Money now">
        <TabsList className="flex h-auto flex-wrap print:hidden">
          {tabs.map(tab => (
            <TabsTrigger key={tab.name} value={tab.name}>
              {tr(tab.name)}
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map(tab => (
          <TabsContent key={tab.name} value={tab.name}>
            {tab.content}
          </TabsContent>
        ))}
      </Tabs>
    </section>
  );
}
