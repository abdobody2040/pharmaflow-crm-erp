import { FormEvent, ReactNode, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { Field } from "@/components/FormField";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import type { TwoStepPolicy } from "@shared/twoStep";

function CodeInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Input
      required
      autoFocus
      dir="ltr"
      inputMode="numeric"
      autoComplete="one-time-code"
      minLength={6}
      maxLength={32}
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  );
}

function PasswordInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Input
      required
      type="password"
      dir="ltr"
      autoComplete="current-password"
      value={value}
      onChange={event => onChange(event.target.value)}
    />
  );
}

function RecoveryCodes({
  codes,
  onDone,
}: {
  codes: string[];
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  return (
    <div className="grid gap-4">
      <p className="text-sm leading-6">
        {tr(
          "Keep these recovery codes somewhere safe, away from your phone. Each one signs you in once if you lose the phone. They are not shown again."
        )}
      </p>
      <ul
        dir="ltr"
        data-i18n-dynamic="true"
        aria-label={tr("Recovery codes")}
        className="grid grid-cols-2 gap-2 rounded-lg bg-muted p-4 font-mono text-sm sm:w-fit sm:gap-x-8"
      >
        {codes.map(code => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button onClick={onDone}>{tr("I saved the codes")}</Button>
        <Button
          variant="outline"
          onClick={() =>
            navigator.clipboard
              .writeText(codes.join("\n"))
              .then(() => toast.success(tr("Copied.")))
              .catch(() => toast.error(tr("Copying did not work.")))
          }
        >
          {tr("Copy the codes")}
        </Button>
      </div>
    </div>
  );
}

/** Password, then the QR code, then the recovery codes. */
export function TwoStepSetup({ onDone }: { onDone: () => void }) {
  const { tr } = useLanguage();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const onError = (error: { message: string }) =>
    toast.error(tr(error.message));
  const start = trpc.auth.twoStep.start.useMutation({ onError });
  const confirm = trpc.auth.twoStep.confirm.useMutation({ onError });
  if (confirm.data)
    return <RecoveryCodes codes={confirm.data.recoveryCodes} onDone={onDone} />;
  if (!start.data)
    return (
      <form
        className="grid gap-4 sm:max-w-sm"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          start.mutate({ password });
        }}
      >
        <Field label="Current password">
          <PasswordInput value={password} onChange={setPassword} />
        </Field>
        <Button disabled={start.isPending} className="w-fit">
          {tr("Continue")}
        </Button>
      </form>
    );
  return (
    <form
      className="grid gap-4 sm:max-w-md"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        confirm.mutate({ code });
      }}
    >
      <p className="text-sm leading-6">
        {tr(
          "Open an authenticator app on your phone, such as Google Authenticator or Microsoft Authenticator, and scan this code."
        )}
      </p>
      <div className="w-fit rounded-lg border bg-white p-3">
        <QRCodeSVG value={start.data.uri} size={176} />
      </div>
      <p className="text-sm leading-6 text-muted-foreground">
        {tr("If you cannot scan it, type this key in the app:")}{" "}
        <span
          dir="ltr"
          data-i18n-dynamic="true"
          data-testid="two-step-key"
          className="break-all font-mono text-foreground"
        >
          {start.data.secret.match(/.{4}/g)!.join(" ")}
        </span>
      </p>
      <Field label="The 6-digit code from the app">
        <CodeInput value={code} onChange={setCode} />
      </Field>
      <Button disabled={confirm.isPending} className="w-fit">
        {tr("Turn on two-step sign-in")}
      </Button>
    </form>
  );
}

const Shell = ({ children }: { children: ReactNode }) => (
  <section className="grid gap-4 rounded-xl border border-border bg-card p-5 md:col-span-2">
    {children}
  </section>
);

export function TwoStepCard() {
  const { tr } = useLanguage();
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const status = trpc.auth.twoStep.status.useQuery();
  const [open, setOpen] = useState<"setup" | "codes" | "off" | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const close = async () => {
    setOpen(null);
    setPassword("");
    setCode("");
    renew.reset();
    await Promise.all([
      utils.auth.me.invalidate(),
      utils.auth.twoStep.status.invalidate(),
    ]);
  };
  const onError = (error: { message: string }) =>
    toast.error(tr(error.message));
  const renew = trpc.auth.twoStep.renewRecoveryCodes.useMutation({ onError });
  const disable = trpc.auth.twoStep.disable.useMutation({
    onSuccess: () => {
      toast.success(tr("Two-step sign-in is off."));
      return close();
    },
    onError,
  });
  if (!user || !status.data) return null;
  const { enabled, recoveryCodesLeft } = status.data;
  return (
    <Shell>
      <div>
        <h2 className="text-base font-medium">{tr("Two-step sign-in")}</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {tr(
            "After your password, you enter a code from an app on your phone. Someone who learns your password still cannot get in."
          )}
        </p>
      </div>
      {open === "setup" ? (
        <TwoStepSetup onDone={close} />
      ) : renew.data ? (
        <RecoveryCodes codes={renew.data.recoveryCodes} onDone={close} />
      ) : open ? (
        <form
          className="grid gap-4 sm:max-w-sm"
          onSubmit={(event: FormEvent) => {
            event.preventDefault();
            if (open === "codes") renew.mutate({ code });
            else disable.mutate({ password, code });
          }}
        >
          {open === "off" && (
            <Field label="Current password">
              <PasswordInput value={password} onChange={setPassword} />
            </Field>
          )}
          <Field label="The 6-digit code from the app">
            <CodeInput value={code} onChange={setCode} />
          </Field>
          <div className="flex gap-2">
            <Button disabled={renew.isPending || disable.isPending}>
              {tr(open === "codes" ? "Get new recovery codes" : "Turn it off")}
            </Button>
            <Button type="button" variant="outline" onClick={close}>
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      ) : enabled ? (
        <>
          <p className="text-sm">
            {tr("Two-step sign-in is on.")} {tr("Recovery codes left:")}{" "}
            <span className="tabular-nums">{recoveryCodesLeft}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setOpen("codes")}>
              {tr("New recovery codes")}
            </Button>
            <Button variant="outline" onClick={() => setOpen("off")}>
              {tr("Turn it off or change the phone")}
            </Button>
          </div>
        </>
      ) : (
        <Button className="w-fit" onClick={() => setOpen("setup")}>
          {tr("Set up two-step sign-in")}
        </Button>
      )}
    </Shell>
  );
}

const policies: Record<TwoStepPolicy, string> = {
  optional: "Each employee chooses",
  managers: "Required for everyone except representatives",
  everyone: "Required for everyone",
};

export function TwoStepPolicyCard() {
  const { tr } = useLanguage();
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const isAdmin = user?.role === "admin";
  const settings = trpc.company.settings.useQuery(undefined, {
    enabled: isAdmin,
  });
  const [choice, setChoice] = useState<TwoStepPolicy>();
  const save = trpc.company.setTwoStepPolicy.useMutation({
    onSuccess: async () => {
      toast.success(tr("The sign-in rule was saved."));
      await Promise.all([
        utils.company.settings.invalidate(),
        utils.auth.me.invalidate(),
      ]);
      setChoice(undefined);
    },
    onError: error => toast.error(tr(error.message)),
  });
  const saved = settings.data?.twoStepPolicy;
  if (!isAdmin || !saved) return null;
  const policy = choice ?? saved;
  return (
    <Shell>
      <div>
        <h2 className="text-base font-medium">
          {tr("Two-step sign-in for the company")}
        </h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {tr(
            "Employees the rule covers are asked to set it up before they can continue, on the web and in the mobile app. Visits waiting on a phone are kept."
          )}
        </p>
      </div>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          save.mutate({ twoStepPolicy: policy });
        }}
      >
        <Field label="Who must use it">
          <select
            value={policy}
            onChange={event => setChoice(event.target.value as TwoStepPolicy)}
          >
            {Object.entries(policies).map(([value, label]) => (
              <option key={value} value={value}>
                {tr(label)}
              </option>
            ))}
          </select>
        </Field>
        <Button disabled={policy === saved || save.isPending}>
          {tr("Save the rule")}
        </Button>
      </form>
    </Shell>
  );
}

/** Takes the place of every screen until the account meets its company's rule. */
export function TwoStepRequired({
  onSignOut,
  onDone,
}: {
  onSignOut: () => void;
  onDone: () => void;
}) {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  return (
    <main className="grid min-h-screen place-items-center p-6">
      <div className="grid w-full max-w-lg gap-5 rounded-xl border bg-card p-6">
        <div>
          <h1 className="text-xl font-medium">
            {tr("Set up two-step sign-in")}
          </h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {tr(
              "Your company asks for a code from your phone as well as your password. It takes about two minutes, once."
            )}
          </p>
        </div>
        <TwoStepSetup
          onDone={async () => {
            await utils.invalidate();
            onDone();
          }}
        />
        <button
          onClick={onSignOut}
          className="w-fit text-sm text-muted-foreground hover:text-foreground"
        >
          {tr("Sign out")}
        </button>
      </div>
    </main>
  );
}
