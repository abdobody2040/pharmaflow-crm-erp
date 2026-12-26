import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/_core/hooks/useAuth";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

export default function EmailVerificationCard() {
  const { tr } = useLanguage();
  const { user } = useAuth();
  const send = trpc.auth.requestEmailVerification.useMutation({
    onSuccess: () => toast.success(tr("The confirmation link was sent.")),
    onError: error => toast.error(tr(error.message)),
  });
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-card p-5 md:col-span-2">
      <h2 className="text-base font-medium">{tr("Confirm your email")}</h2>
      <p
        className="text-sm text-muted-foreground"
        data-i18n-dynamic="true"
        dir="ltr"
      >
        {user?.email}
      </p>
      {user?.emailVerified ? (
        <p className="text-sm">{tr("Your email is confirmed.")}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {tr(
              "A confirmed email lets you reset a forgotten password yourself."
            )}
          </p>
          <Button
            disabled={send.isPending}
            onClick={() => send.mutate()}
            className="md:w-fit"
          >
            {tr("Send the confirmation link")}
          </Button>
        </>
      )}
    </div>
  );
}
