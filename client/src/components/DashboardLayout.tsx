import { useAuth } from "@/_core/hooks/useAuth";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { cn } from "@/lib/utils";
import {
  Banknote,
  BarChart3,
  Building2,
  Cable,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  ChartLine,
  ChevronsUpDown,
  ClipboardList,
  ClipboardPen,
  ContactRound,
  FileSignature,
  FileCheck2,
  FileText,
  Gift,
  Handshake,
  IdCard,
  KanbanSquare,
  Landmark,
  Languages,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Map,
  MapPinned,
  Megaphone,
  Menu,
  MessageSquareText,
  Percent,
  Receipt,
  Route,
  ScanBarcode,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Truck,
  Target,
  UsersRound,
  Warehouse,
} from "lucide-react";
import { useState } from "react";
import { useLocation } from "wouter";
import LoginPage from "@/pages/Login";
import { TwoStepRequired } from "@/components/TwoStep";
import { pageIsOpen } from "@shared/features";
import { CapsuleMark } from "@/components/Capsules";
import { useLanguage } from "@/contexts/LanguageContext";

type MenuItem = {
  label: string;
  path: string;
  icon: typeof LayoutDashboard;
  roles?: string[];
};

const sections: Array<{ title: string; items: MenuItem[] }> = [
  {
    title: "Workspace",
    items: [{ label: "Command Center", path: "/", icon: LayoutDashboard }],
  },
  {
    title: "Rep Tools",
    items: [
      {
        label: "My Field Day",
        path: "/rep",
        icon: CalendarCheck,
        roles: ["admin", "manager", "rep"],
      },
      {
        label: "Call Assistant",
        path: "/rep/assistant",
        icon: MessageSquareText,
        roles: ["admin", "manager", "rep"],
      },
    ],
  },
  {
    title: "Sales",
    items: [
      {
        label: "Sales & Collections",
        path: "/sales",
        icon: Receipt,
        roles: ["admin", "manager", "rep", "exec", "accountant"],
      },
      {
        label: "Suppliers",
        path: "/suppliers",
        icon: Truck,
        roles: ["admin", "manager", "exec", "accountant"],
      },
      {
        label: "Cost & Profit Margin",
        path: "/costs",
        icon: Percent,
        roles: ["admin", "manager", "exec", "accountant"],
      },
      {
        label: "Accounts & Banks",
        path: "/accounting",
        icon: Landmark,
        roles: ["admin", "exec", "accountant"],
      },
      {
        label: "E-invoicing",
        path: "/e-invoicing",
        icon: FileCheck2,
        roles: ["admin", "manager", "exec"],
      },
      {
        label: "Distributor sales",
        path: "/distributor-sales",
        icon: Truck,
        roles: ["admin", "manager", "rep", "exec"],
      },
      {
        label: "Targets and incentives",
        path: "/incentives",
        icon: Target,
        roles: ["admin", "manager", "rep", "exec"],
      },
    ],
  },
  {
    title: "People",
    items: [
      {
        label: "ERP / HR",
        path: "/hr",
        icon: UsersRound,
        roles: ["admin", "manager", "rep", "hr"],
      },
      {
        label: "Salaries",
        path: "/payroll",
        icon: Banknote,
        roles: ["admin", "manager", "rep", "hr", "exec", "accountant"],
      },
    ],
  },
  {
    title: "Engagement",
    items: [
      {
        label: "Marketing & CLM",
        path: "/marketing",
        icon: Megaphone,
        roles: ["admin", "manager", "exec"],
      },
    ],
  },
  {
    title: "Intelligence",
    items: [
      {
        label: "AI Control Center",
        path: "/ai",
        icon: SlidersHorizontal,
        roles: ["admin", "manager"],
      },
      {
        label: "Analytics & Alerts",
        path: "/analytics",
        icon: ChartLine,
        roles: ["admin", "manager", "exec"],
      },
      {
        label: "BI Dashboards",
        path: "/bi",
        icon: BarChart3,
        roles: ["admin", "manager", "rep", "exec"],
      },
    ],
  },
  {
    title: "Routing",
    items: [
      {
        label: "Daily Routes",
        path: "/routes",
        icon: Route,
        roles: ["admin", "manager", "rep"],
      },
    ],
  },
  {
    title: "Operations",
    items: [
      {
        label: "GPS Operations",
        path: "/tracking",
        icon: MapPinned,
        roles: ["admin", "manager", "exec"],
      },
      {
        label: "Operations Expansion",
        path: "/operations",
        icon: Handshake,
        roles: ["admin", "manager", "rep", "hr", "exec"],
      },
      {
        label: "Warehouse Inventory",
        path: "/inventory",
        icon: Warehouse,
        roles: ["admin", "manager", "rep", "exec", "accountant"],
      },
      {
        label: "Barcodes and drug tracking",
        path: "/traceability",
        icon: ScanBarcode,
        roles: ["admin", "manager", "exec"],
      },
    ],
  },
  {
    title: "Platform",
    items: [
      {
        label: "Tenant Management",
        path: "/tenants",
        icon: Building2,
        roles: ["super_admin"],
      },
    ],
  },
  {
    title: "Core CRM",
    items: [
      {
        label: "Accounts & HCPs",
        path: "/crm/accounts",
        icon: Building2,
        roles: ["admin", "manager", "rep", "exec"],
      },
      {
        label: "Contacts",
        path: "/crm/contacts",
        icon: ContactRound,
        roles: ["admin", "manager", "rep", "exec"],
      },
      {
        label: "Territories & Plans",
        path: "/crm/plans",
        icon: CalendarRange,
        roles: ["admin", "manager", "rep", "exec"],
      },
      {
        label: "Manage Territories",
        path: "/crm/territories",
        icon: Map,
        roles: ["admin", "manager"],
      },
      {
        label: "Cycle Planner",
        path: "/crm/cycles",
        icon: CalendarDays,
        roles: ["admin", "manager", "rep"],
      },
      {
        label: "Opportunity Pipeline",
        path: "/crm/opportunities",
        icon: KanbanSquare,
        roles: ["admin", "manager", "rep", "exec"],
      },
    ],
  },
  {
    title: "Field Records",
    items: [
      {
        label: "Employee Directory",
        path: "/directory",
        icon: IdCard,
        roles: ["admin", "manager", "hr", "exec"],
      },
      {
        label: "Visit Logs",
        path: "/visits",
        icon: ClipboardList,
        roles: ["admin", "manager", "rep", "exec"],
      },
      {
        label: "Log Visit",
        path: "/visits/new",
        icon: ClipboardPen,
        roles: ["admin", "manager", "rep"],
      },
      {
        label: "Sample Transactions",
        path: "/samples",
        icon: Gift,
        roles: ["admin", "manager", "exec"],
      },
      {
        label: "E-Signatures",
        path: "/signatures",
        icon: FileSignature,
        roles: ["admin", "manager", "exec"],
      },
    ],
  },
  {
    title: "Governance",
    items: [
      {
        label: "Compliance Review",
        path: "/compliance",
        icon: ShieldCheck,
        roles: ["admin", "exec"],
      },
      {
        label: "Data protection",
        path: "/privacy",
        icon: LockKeyhole,
        roles: ["admin", "manager"],
      },
      {
        label: "Document Register",
        path: "/documents",
        icon: FileText,
        roles: ["admin", "manager", "hr", "exec"],
      },
      {
        label: "Integrations",
        path: "/integrations",
        icon: Cable,
        roles: ["admin"],
      },
      {
        label: "Terminology",
        path: "/terminology",
        icon: Languages,
        roles: ["admin", "manager"],
      },
      { label: "Settings", path: "/settings", icon: Settings },
    ],
  },
];

const roleNames: Record<string, string> = {
  super_admin: "Platform administrator",
  admin: "Administrator",
  manager: "Manager",
  rep: "Representative",
  hr: "Human resources",
  exec: "Executive",
  accountant: "Accountant",
};

function initials(name: string | null | undefined) {
  return (name ?? "PF")
    .split(" ")
    .map(part => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function FeatureClosed() {
  const { tr } = useLanguage();
  return (
    <div className="rounded-xl border border-border bg-card p-10 text-center">
      <h1 className="text-xl font-medium">
        {tr("This feature is not open for your company.")}
      </h1>
      <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-muted-foreground">
        {tr(
          "Ask your PharmaFlow provider to open it. Records saved earlier are kept."
        )}
      </p>
    </div>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const { loading, user, logout } = useAuth();
  const { language, toggleLanguage, tr } = useLanguage();
  const [location, setLocation] = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const setUpNow = !!user?.twoStepRequired && !user.twoStepEnabled;
  // Stays open after the code is accepted, until the recovery codes are saved.
  const [settingUp, setSettingUp] = useState(false);
  if (setUpNow && !settingUp) setSettingUp(true);

  if (loading) return <div className="min-h-screen" />;
  if (!user) return <LoginPage />;
  if (setUpNow || settingUp)
    return (
      <TwoStepRequired
        onSignOut={logout}
        onDone={() => setSettingUp(false)}
      />
    );

  const currentSection = sections.find(section =>
    section.items.some(item => item.path === location)
  )?.title;
  const allowedSections = sections
    .map(section => ({
      ...section,
      items: section.items.filter(
        item =>
          (!item.roles || item.roles.includes(user.role)) &&
          (user.role === "super_admin" || pageIsOpen(item.path, user.features))
      ),
    }))
    .filter(section => section.items.length > 0);

  const startEdge = language === "ar" ? "right-0" : "left-0";
  const offScreen =
    language === "ar" ? "translate-x-full" : "-translate-x-full";

  return (
    <div className="min-h-screen">
      <aside
        className={cn(
          "fixed inset-y-0 z-50 flex w-64 flex-col border-e bg-card transition-transform duration-200 lg:translate-x-0",
          startEdge,
          mobileOpen ? "translate-x-0" : offScreen
        )}
      >
        <div className="flex h-14 shrink-0 items-center gap-2 px-5">
          <CapsuleMark />
          <p className="text-base font-medium">PharmaFlow</p>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 pb-4">
          {allowedSections.map((section, index) => {
            // A heading over a single link would only repeat it.
            const titled = section.items.length > 1;
            const afterGroup =
              (allowedSections[index - 1]?.items.length ?? 0) > 1;
            return (
              <div
                key={section.title}
                className={titled ? "mt-5" : afterGroup ? "mt-4" : "mt-0.5"}
              >
                {titled && (
                  <p className="mb-1 px-2 text-xs leading-5 text-muted-foreground">
                    {section.title}
                  </p>
                )}
                <div className="space-y-0.5">
                  {section.items.map(item => {
                    const active = location === item.path;
                    return (
                      <button
                        key={item.path}
                        aria-current={active ? "page" : undefined}
                        onClick={() => {
                          setLocation(item.path);
                          setMobileOpen(false);
                        }}
                        className={cn(
                          "flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-start text-sm transition-colors lg:h-8",
                          active
                            ? "bg-muted font-medium text-foreground"
                            : "text-secondary-foreground hover:bg-muted hover:text-foreground"
                        )}
                      >
                        <item.icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            active ? "text-primary" : "text-muted-foreground"
                          )}
                        />
                        <span className="flex-1 truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        <div className="relative shrink-0 border-t p-3">
          {profileOpen && (
            <div className="absolute inset-x-3 bottom-full z-10 mb-2 rounded-lg border bg-popover p-1 shadow-[0_8px_24px_rgba(0,0,0,0.06)]">
              <button
                onClick={toggleLanguage}
                className="flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-start text-sm transition-colors hover:bg-muted"
              >
                <Languages className="h-4 w-4 text-muted-foreground" />
                {language === "ar" ? "English" : "العربية"}
              </button>
              <button
                onClick={logout}
                className="flex h-9 w-full items-center gap-2.5 rounded-md px-2 text-start text-sm text-destructive transition-colors hover:bg-danger-soft"
              >
                <LogOut className="h-4 w-4" />
                {language === "ar" ? "تسجيل الخروج" : "Sign out"}
              </button>
            </div>
          )}
          <button
            onClick={() => setProfileOpen(open => !open)}
            aria-expanded={profileOpen}
            aria-label={
              language === "ar" ? "فتح قائمة الملف الشخصي" : "Open profile menu"
            }
            className="flex w-full items-center gap-2.5 rounded-md p-2 text-start transition-colors hover:bg-muted"
          >
            <Avatar className="h-8 w-8">
              <AvatarFallback
                data-i18n-dynamic="true"
                className="bg-muted text-xs font-medium text-secondary-foreground"
              >
                {initials(user.name)}
              </AvatarFallback>
            </Avatar>
            <span className="min-w-0 flex-1">
              <span
                data-i18n-dynamic="true"
                className="block truncate text-sm font-medium"
              >
                {user.name ?? tr("Platform user")}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {tr(roleNames[user.role] ?? user.role)}
              </span>
            </span>
            <ChevronsUpDown className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        </div>
      </aside>

      {mobileOpen && (
        <button
          aria-label={tr("Close navigation")}
          className="fixed inset-0 z-40 bg-black/40 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <main className="min-h-screen lg:ps-64">
        <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b bg-background px-4 lg:hidden">
          <button
            aria-label={tr("Open navigation")}
            onClick={() => setMobileOpen(true)}
            className="grid h-10 w-10 place-items-center rounded-md text-secondary-foreground transition-colors hover:bg-muted"
          >
            <Menu className="h-[18px] w-[18px]" />
          </button>
          <p className="truncate text-sm font-medium">
            {currentSection ?? "PharmaFlow"}
          </p>
        </header>
        <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {user.role === "super_admin" ||
          pageIsOpen(location, user.features) ? (
            children
          ) : (
            <FeatureClosed />
          )}
        </div>
      </main>
    </div>
  );
}
