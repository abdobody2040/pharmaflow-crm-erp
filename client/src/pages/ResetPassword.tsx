import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

export default function ResetPasswordPage() {
  const { tr } = useLanguage();
  const [, setLocation] = useLocation();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const reset = trpc.auth.resetPassword.useMutation({
    onSuccess: () => {
      toast.success(tr("Your password was changed. Sign in with the new one."));
      setLocation("/");
    },
    onError: error => toast.error(tr(error.message)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password !== confirm) {
      toast.error(tr("The new passwords do not match."));
      return;
    }
    reset.mutate({
      token: window.location.hash.slice(1),
      newPassword: password,
    });
  };
  const field = (
    label: string,
    value: string,
    change: (value: string) => void
  ) => (
    <label className="grid gap-1.5 text-sm font-semibold text-slate-600">
      {tr(label)}
      <Input
        required
        type="password"
        dir="ltr"
        autoComplete="new-password"
        minLength={14}
        value={value}
        onChange={event => change(event.target.value)}
      />
    </label>
  );
  return (
    <main className="grid min-h-screen place-items-center bg-[#f3f6f8] p-6">
      <form
        onSubmit={submit}
        className="grid w-full max-w-sm gap-4 rounded-3xl border border-slate-200 bg-white p-7"
      >
        <h1 className="text-xl font-bold">{tr("Choose a new password")}</h1>
        {field("New password (14 characters or more)", password, setPassword)}
        {field("Repeat the new password", confirm, setConfirm)}
        <Button
          disabled={reset.isPending}
          className="bg-[#147d66] hover:bg-[#0f6956]"
        >
          {tr("Save the new password")}
        </Button>
      </form>
    </main>
  );
}
