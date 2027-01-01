import { useAuth } from "@/_core/hooks/useAuth";
import ApiKeys from "@/components/integrations/ApiKeys";
import DeveloperGuide from "@/components/integrations/DeveloperGuide";
import Webhooks from "@/components/integrations/Webhooks";
import { PageHeader } from "@/components/Page";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";

export default function IntegrationsPage() {
  const { user } = useAuth();
  const { tr } = useLanguage();
  if (user?.role !== "admin")
    return (
      <Card>
        <CardContent className="p-10 text-center text-sm">
          {tr("Only an administrator can connect other systems.")}
        </CardContent>
      </Card>
    );
  return (
    <div className="space-y-6">
      <PageHeader
        title={tr("Integrations")}
        description={tr(
          "Connect PharmaFlow to your online shop, your accounting program or any other system."
        )}
      />
      <ApiKeys />
      <Webhooks />
      <DeveloperGuide />
    </div>
  );
}
