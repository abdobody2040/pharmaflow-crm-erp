import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

const empty = { current: "", next: "", confirm: "" };

export default function ChangePasswordCard() {
  const { tr } = useLanguage();
  const [form, setForm] = useState(empty);
  const change = trpc.auth.changePassword.useMutation({
    onSuccess: () => {
      setForm(empty);
      toast.success(tr("Your password was changed."));
    },
    onError: error => toast.error(tr(error.message)),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form.next !== form.confirm) {
      toast.error(tr("The new passwords do not match."));
      return;
    }
    change.mutate({ currentPassword: form.current, newPassword: form.next });
  };
  const field = (
    name: keyof typeof empty,
    label: string,
    autoComplete: string,
    minLength?: number
  ) => (
    <label className="grid gap-1.5 text-sm font-medium text-secondary-foreground">
      {tr(label)}
      <Input
        required
        type="password"
        dir="ltr"
        autoComplete={autoComplete}
        minLength={minLength}
        value={form[name]}
        onChange={event =>
          setForm(current => ({ ...current, [name]: event.target.value }))
        }
      />
    </label>
  );
  return (
    <form
      onSubmit={submit}
      className="grid gap-4 rounded-xl border border-border bg-card p-5 md:col-span-2 md:grid-cols-3"
    >
      <h2 className="text-base font-medium md:col-span-3">
        {tr("Change your password")}
      </h2>
      {field("current", "Current password", "current-password")}
      {field(
        "next",
        "New password (14 characters or more)",
        "new-password",
        14
      )}
      {field("confirm", "Repeat the new password", "new-password", 14)}
      <Button disabled={change.isPending} className="md:w-fit">
        {tr("Change password")}
      </Button>
    </form>
  );
}
