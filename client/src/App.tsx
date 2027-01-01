import { PageHeader } from "@/components/Page";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import DashboardLayout from "@/components/DashboardLayout";
import NotFound from "@/pages/NotFound";
import ComplianceRegistry from "@/pages/ComplianceRegistry";
import SamplesPage from "@/pages/Samples";
import ChangePasswordCard from "@/components/ChangePasswordCard";
import CompanyCurrencyCard from "@/components/CompanyCurrencyCard";
import EmailVerificationCard from "@/components/EmailVerificationCard";
import { TwoStepCard, TwoStepPolicyCard } from "@/components/TwoStep";
import PrivacyPage from "@/pages/Privacy";
import UnsubscribePage from "@/pages/Unsubscribe";
import ResetPasswordPage from "@/pages/ResetPassword";
import VerifyEmailPage from "@/pages/VerifyEmail";
import DirectoryPage from "@/pages/Directory";
import Overview from "@/pages/Overview";
import TenantsPage from "@/pages/Tenants";
import AccountsPage from "@/pages/Accounts";
import { OpportunitiesPage, PlansPage } from "@/pages/CRM";
import { VisitCapturePage } from "@/pages/CRMOperations";
import ContactsPage from "@/pages/Contacts";
import {
  AccountDetail,
  CyclePlanner,
  TerritoryManager,
} from "@/pages/CRMPlanning";
import RepWorkspace from "@/pages/RepWorkspace";
import TrackingPage from "@/pages/Tracking";
import RoutesPage from "@/pages/Routes";
import HRPage from "@/pages/HR";
import MarketingPage from "@/pages/Marketing";
import AIControlCenter from "@/pages/AIControlCenter";
import RepAIWorkspace from "@/pages/RepAIWorkspace";
import Analytics from "@/pages/Analytics";
import BI from "@/pages/BI";
import ComplianceAdmin from "@/pages/ComplianceAdmin";
import OperationsExpansion from "@/pages/OperationsExpansion";
import TerminologyPage from "@/pages/Terminology";
import VisitRecordsPage from "@/pages/VisitRecords";
import SalesPage from "@/pages/Sales";
import SalesInvoicePage, { SalesReturnPage } from "@/pages/SalesInvoice";
import InventoryPage from "@/pages/Inventory";
import TraceabilityPage from "@/pages/Traceability";
import CartonLabelsPage from "@/pages/CartonLabels";
import DocumentsPage from "@/pages/Documents";
import SuppliersPage, { SupplierDetail } from "@/pages/Suppliers";
import CostsPage from "@/pages/Costs";
import AccountingPage from "@/pages/Accounting";
import EInvoicingPage from "@/pages/EInvoicing";
import IncentivesPage from "@/pages/Incentives";
import DistributorSalesPage from "@/pages/DistributorSales";
import PayrollPage from "@/pages/Payroll";
import PayslipPage from "@/pages/Payslip";
import IntegrationsPage from "@/pages/Integrations";
import { Route, Switch } from "wouter";
import ErrorBoundary from "./components/ErrorBoundary";
import { ThemeProvider } from "./contexts/ThemeContext";

function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Settings" />
      <div className="grid gap-6 md:grid-cols-2">
        <ChangePasswordCard />
        <TwoStepCard />
        <TwoStepPolicyCard />
        <EmailVerificationCard />
        <CompanyCurrencyCard />
        <div className="rounded-xl border border-border bg-card p-5">
          <h2 className="text-base font-medium">Self-hosted runtime</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            The included Docker Compose stack runs the Node application, MySQL
            database, and Nginx proxy with environment-templated configuration.
          </p>
        </div>
        <div className="rounded-xl border border-border bg-card p-5">
          <h2 className="text-base font-medium">Append-only records</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            Application routes do not register update or delete operations for
            visit logs, samples, e-signatures, or audit evidence. The MySQL
            deployment migration also installs mutation-blocking triggers.
          </p>
        </div>
      </div>
    </div>
  );
}
function Framed({ children }: { children: React.ReactNode }) {
  return <DashboardLayout>{children}</DashboardLayout>;
}
function Router() {
  return (
    <Switch>
      <Route path="/">
        <Framed>
          <Overview />
        </Framed>
      </Route>
      <Route path="/settings">
        <Framed>
          <SettingsPage />
        </Framed>
      </Route>
      <Route path="/reset-password">
        <ResetPasswordPage />
      </Route>
      <Route path="/unsubscribe/:token">
        <UnsubscribePage />
      </Route>
      <Route path="/privacy">
        <Framed>
          <PrivacyPage />
        </Framed>
      </Route>
      <Route path="/verify-email">
        <Framed>
          <VerifyEmailPage />
        </Framed>
      </Route>
      <Route path="/operations">
        <Framed>
          <OperationsExpansion />
        </Framed>
      </Route>
      <Route path="/sales/invoices/:id/returns/:returnId">
        <SalesReturnPage />
      </Route>
      <Route path="/sales/invoices/:id">
        <SalesInvoicePage />
      </Route>
      <Route path="/sales">
        <Framed>
          <SalesPage />
        </Framed>
      </Route>
      <Route path="/suppliers/:id">
        <Framed>
          <SupplierDetail />
        </Framed>
      </Route>
      <Route path="/suppliers">
        <Framed>
          <SuppliersPage />
        </Framed>
      </Route>
      <Route path="/costs">
        <Framed>
          <CostsPage />
        </Framed>
      </Route>
      <Route path="/accounting">
        <Framed>
          <AccountingPage />
        </Framed>
      </Route>
      <Route path="/e-invoicing">
        <Framed>
          <EInvoicingPage />
        </Framed>
      </Route>
      <Route path="/incentives">
        <Framed>
          <IncentivesPage />
        </Framed>
      </Route>
      <Route path="/distributor-sales">
        <Framed>
          <DistributorSalesPage />
        </Framed>
      </Route>
      <Route path="/payroll/slips/:id">
        <PayslipPage />
      </Route>
      <Route path="/payroll">
        <Framed>
          <PayrollPage />
        </Framed>
      </Route>
      <Route path="/inventory">
        <Framed>
          <InventoryPage />
        </Framed>
      </Route>
      <Route path="/traceability/labels/:id">
        <CartonLabelsPage />
      </Route>
      <Route path="/traceability">
        <Framed>
          <TraceabilityPage />
        </Framed>
      </Route>
      <Route path="/documents">
        <Framed>
          <DocumentsPage />
        </Framed>
      </Route>
      <Route path="/integrations">
        <Framed>
          <IntegrationsPage />
        </Framed>
      </Route>
      <Route path="/terminology">
        <Framed>
          <TerminologyPage />
        </Framed>
      </Route>
      <Route path="/compliance">
        <Framed>
          <ComplianceAdmin />
        </Framed>
      </Route>
      <Route path="/bi">
        <Framed>
          <BI />
        </Framed>
      </Route>
      <Route path="/rep">
        <Framed>
          <RepWorkspace />
        </Framed>
      </Route>
      <Route path="/rep/assistant">
        <Framed>
          <RepAIWorkspace />
        </Framed>
      </Route>
      <Route path="/ai">
        <Framed>
          <AIControlCenter />
        </Framed>
      </Route>
      <Route path="/analytics">
        <Framed>
          <Analytics />
        </Framed>
      </Route>
      <Route path="/marketing">
        <Framed>
          <MarketingPage />
        </Framed>
      </Route>
      <Route path="/routes">
        <Framed>
          <RoutesPage />
        </Framed>
      </Route>
      <Route path="/hr">
        <Framed>
          <HRPage />
        </Framed>
      </Route>
      <Route path="/tracking">
        <Framed>
          <TrackingPage />
        </Framed>
      </Route>
      <Route path="/tenants">
        <Framed>
          <TenantsPage />
        </Framed>
      </Route>
      <Route path="/crm/accounts/:id">
        <Framed>
          <AccountDetail />
        </Framed>
      </Route>
      <Route path="/crm/accounts">
        <Framed>
          <AccountsPage />
        </Framed>
      </Route>
      <Route path="/crm/contacts">
        <Framed>
          <ContactsPage />
        </Framed>
      </Route>
      <Route path="/crm/plans">
        <Framed>
          <PlansPage />
        </Framed>
      </Route>
      <Route path="/crm/territories">
        <Framed>
          <TerritoryManager />
        </Framed>
      </Route>
      <Route path="/crm/cycles">
        <Framed>
          <CyclePlanner />
        </Framed>
      </Route>
      <Route path="/crm/opportunities">
        <Framed>
          <OpportunitiesPage />
        </Framed>
      </Route>
      <Route path="/visits/new">
        <Framed>
          <VisitCapturePage />
        </Framed>
      </Route>
      <Route path="/directory">
        <Framed>
          <DirectoryPage />
        </Framed>
      </Route>
      <Route path="/visits">
        <Framed>
          <VisitRecordsPage />
        </Framed>
      </Route>
      <Route path="/samples">
        <Framed>
          <SamplesPage />
        </Framed>
      </Route>
      <Route path="/signatures">
        <Framed>
          <ComplianceRegistry />
        </Framed>
      </Route>
      <Route component={NotFound} />
    </Switch>
  );
}
function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider defaultTheme="light">
        <TooltipProvider>
          <Toaster />
          <Router />
        </TooltipProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
export default App;
