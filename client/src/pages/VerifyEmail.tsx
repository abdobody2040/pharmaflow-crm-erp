import { toast } from "sonner";
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

export default function VerifyEmailPage() {
  const { tr } = useLanguage();
  const [, setLocation] = useLocation();
  const utils = trpc.useUtils();
  const verify = trpc.auth.verifyEmail.useMutation({
    onSuccess: async () => {
      await utils.auth.me.invalidate();
      toast.success(tr("Your email is confirmed."));
      setLocation("/settings");
    },
    onError: error => toast.error(tr(error.message)),
  });
  return (
    <div className="grid gap-4 rounded-3xl border border-slate-200 bg-white p-7">
      <h2 className="text-xl font-bold">{tr("Confirm your email")}</h2>
      <Button
        disabled={verify.isPending}
        onClick={() =>
          verify.mutate({ token: window.location.hash.slice(1) })
        }
        className="bg-[#147d66] hover:bg-[#0f6956] md:w-fit"
      >
        {tr("Confirm this email")}
      </Button>
    </div>
  );
}
