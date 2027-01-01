import { BlisterPack, CapsuleMark } from "@/components/Capsules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { trpc, type RouterOutputs } from "@/lib/trpc";
import { useLanguage } from "@/contexts/LanguageContext";
import { AlertCircle, Languages, LoaderCircle } from "lucide-react";
import { FormEvent, useState } from "react";
import { toast } from "sonner";

export default function LoginPage() {
  const { t, toggleLanguage, tr, language } = useLanguage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [tenantSlug, setTenantSlug] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const utils = trpc.useUtils();
  const [secondStep, setSecondStep] = useState<string | null>(null);
  const [code, setCode] = useState("");
  type Session = RouterOutputs["auth"]["finishLogin"];
  const enter = async (user: Session["user"]) => {
    utils.auth.me.setData(undefined, user);
    await utils.auth.me.invalidate();
    toast.success(tr("Secure session established."));
  };
  const finish = trpc.auth.finishLogin.useMutation({
    onSuccess: result => enter(result.user),
    onError: error => {
      setAuthError(tr(error.message));
      setCode("");
      if (error.data?.code === "UNAUTHORIZED") setSecondStep(null);
    },
  });
  const login = trpc.auth.localLogin.useMutation({
    onSuccess: async result => {
      if (result.user) return enter(result.user);
      setPassword("");
      setSecondStep(result.secondStep);
    },
    onError: error => {
      const friendly =
        error.data?.code === "TOO_MANY_REQUESTS"
          ? tr(error.message)
          : error.data?.code === "UNAUTHORIZED"
            ? language === "ar"
              ? "تعذر التحقق من البريد الإلكتروني أو كلمة المرور أو معرّف العميل. راجع البيانات ثم حاول مرة أخرى."
              : "We could not verify your email, password, or tenant identifier. Check the details and try again."
            : language === "ar"
              ? "تعذر إنشاء جلسة آمنة حالياً. أعد المحاولة، أو تواصل مع مسؤول المنصة إذا استمرت المشكلة."
              : "We could not create a secure session right now. Try again, or contact your platform administrator if the issue continues.";
      setAuthError(friendly);
      toast.error(friendly);
    },
  });
  const forgot = trpc.auth.requestPasswordReset.useMutation({
    onSuccess: () =>
      toast.success(
        tr(
          "If this account has a confirmed email, a reset link is on its way. Otherwise ask your administrator."
        )
      ),
    onError: error => toast.error(tr(error.message)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setAuthError(null);
    if (secondStep) return finish.mutate({ secondStep, code });
    login.mutate({ email, password, ...(tenantSlug ? { tenantSlug } : {}) });
  };
  return (
    <div className="grid min-h-screen lg:grid-cols-[1.15fr_.85fr]">
      <section className="relative hidden overflow-hidden border-e bg-secondary p-12 lg:block">
        <div className="flex items-center gap-2">
          <CapsuleMark />
          <p className="text-base font-medium">PharmaFlow</p>
        </div>
        <div className="relative z-10 mt-20 max-w-md">
          <h1 className="text-4xl font-medium leading-tight rtl:leading-snug">
            {tr("Visits, orders and stock for pharma teams, in one place")}
          </h1>
          <p className="mt-4 text-base leading-7 text-secondary-foreground">
            {tr(
              "Every visit is signed, every batch is traced, and each company sees only its own records."
            )}
          </p>
        </div>
        <BlisterPack className="absolute -bottom-40 end-12 w-[min(46%,340px)] rotate-12 drop-shadow-[0_24px_32px_rgba(0,0,0,0.14)]" />
      </section>
      <section className="flex items-center justify-center p-6 lg:p-12">
        <form
          onSubmit={submit}
          aria-busy={login.isPending || finish.isPending}
          className="w-full max-w-sm"
        >
          <button
            type="button"
            onClick={toggleLanguage}
            className="mb-10 flex items-center gap-2 text-sm text-secondary-foreground hover:text-foreground"
          >
            <Languages className="h-4 w-4" />
            {t("language")}
          </button>
          <div className="mb-8">
            <h2 className="mt-2 text-2xl font-medium text-foreground">
              {tr("Sign in")}
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {tr(
                secondStep
                  ? "Open the authenticator app on your phone and type the 6-digit code. If you lost the phone, type a recovery code."
                  : "Sign in to your platform or tenant workspace."
              )}
            </p>
          </div>
          {authError && (
            <div
              role="alert"
              aria-live="assertive"
              className="mb-5 flex gap-3 rounded-lg border border-destructive/25 bg-danger-soft p-3 text-sm leading-5 text-destructive"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <p>{authError}</p>
            </div>
          )}
          {secondStep ? (
            <>
              <div className="space-y-2">
                <Label htmlFor="code">{tr("Code")}</Label>
                <Input
                  id="code"
                  key="code"
                  autoFocus
                  required
                  dir="ltr"
                  autoComplete="one-time-code"
                  minLength={6}
                  maxLength={32}
                  value={code}
                  onChange={event => {
                    setCode(event.target.value);
                    setAuthError(null);
                  }}
                />
              </div>
              <Button className="mt-8 w-full" disabled={finish.isPending}>
                {tr("Sign in securely")}
              </Button>
              <button
                type="button"
                onClick={() => {
                  setSecondStep(null);
                  setCode("");
                  setAuthError(null);
                }}
                className="mt-4 w-full text-center text-sm font-medium text-primary"
              >
                {tr("Use another account")}
              </button>
            </>
          ) : (
            <>
          <div className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="tenant">
                {tr("Tenant slug")}{" "}
                <span className="text-muted-foreground">
                  {tr("(optional for platform)")}
                </span>
              </Label>
              <Input
                id="tenant"
                aria-invalid={Boolean(authError)}
                value={tenantSlug}
                onChange={event => {
                  setTenantSlug(event.target.value);
                  setAuthError(null);
                }}
                placeholder="northstar-pharma"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">{tr("Email address")}</Label>
              <Input
                id="email"
                aria-invalid={Boolean(authError)}
                type="email"
                required
                value={email}
                onChange={event => {
                  setEmail(event.target.value);
                  setAuthError(null);
                }}
                placeholder="you@company.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">{tr("Password")}</Label>
              <Input
                id="password"
                aria-invalid={Boolean(authError)}
                type="password"
                required
                value={password}
                onChange={event => {
                  setPassword(event.target.value);
                  setAuthError(null);
                }}
                placeholder="••••••••••••••"
              />
            </div>
          </div>
          <Button className="mt-8 w-full" disabled={login.isPending}>
            {login.isPending ? (
              <>
                <LoaderCircle className="h-4 w-4 animate-spin" />
                {tr("Establishing secure session…")}
              </>
            ) : (
              tr("Sign in securely")
            )}
          </Button>
          <button
            type="button"
            disabled={forgot.isPending}
            onClick={() => {
              if (!email) {
                toast.error(tr("Enter your email address first."));
                return;
              }
              forgot.mutate({ email, ...(tenantSlug ? { tenantSlug } : {}) });
            }}
            className="mt-4 w-full text-center text-sm font-medium text-primary"
          >
            {tr("Forgot your password?")}
          </button>
            </>
          )}
          <p className="mt-5 text-center text-xs leading-5 text-muted-foreground">
            {tr(
              "This self-hosted environment never stores browser passwords. Tenant accounts are provisioned by your platform administrator."
            )}
          </p>
        </form>
      </section>
    </div>
  );
}
