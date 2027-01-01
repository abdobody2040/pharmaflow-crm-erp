import { useEffect } from "react";
import { Languages } from "lucide-react";
import { toast } from "sonner";
import { useParams } from "wouter";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

const channelNames = {
  email: "email messages",
  sms: "SMS messages",
  whatsapp: "WhatsApp messages",
};

/** Opened by customers from a message, so it has no menu and asks for no account. */
export default function UnsubscribePage() {
  const { t, tr, toggleLanguage, setLanguage } = useLanguage();
  // A customer never chose a language here, so the page follows their browser.
  useEffect(() => {
    if (navigator.language.startsWith("ar")) setLanguage("ar");
  }, [setLanguage]);
  const { token = "" } = useParams<{ token: string }>();
  const view = trpc.privacy.optOut.view.useQuery({ token }, { retry: false });
  const save = trpc.privacy.optOut.save.useMutation({
    onSuccess: () => view.refetch(),
    onError: error => toast.error(tr(error.message)),
  });
  const data = view.data;
  // Opening the page changes nothing, because mail scanners open links too.
  return (
    <main className="grid min-h-screen place-items-center bg-background p-6">
      <div className="grid w-full max-w-md gap-5 rounded-xl border bg-card p-6">
        <button
          type="button"
          onClick={toggleLanguage}
          data-i18n-dynamic="true"
          className="flex w-fit items-center gap-2 text-sm text-secondary-foreground hover:text-foreground"
        >
          <Languages className="h-4 w-4" />
          {t("language")}
        </button>
        {view.isLoading ? null : !data ? (
          <h1 className="text-xl font-medium">
            {tr("This link is not valid.")}
          </h1>
        ) : (
          <>
            <div>
              <h1 className="text-xl font-medium">
                {tr(
                  data.stopped ? "These messages are stopped" : "Stop messages"
                )}
              </h1>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                {tr("Sender")}:{" "}
                <span data-i18n-dynamic="true">{data.sender}</span>
              </p>
              {data.contactAddress && (
                <p className="text-sm leading-6 text-muted-foreground">
                  {tr("To reach them")}:{" "}
                  <span data-i18n-dynamic="true">{data.contactAddress}</span>
                </p>
              )}
            </div>
            {data.stopped && (
              <p role="status" className="text-sm leading-6">
                {tr("You will not get marketing messages here any more:")}{" "}
                {tr(channelNames[data.channel])}
              </p>
            )}
            {!(save.isSuccess && save.variables?.scope === "all") && (
              <div className="flex flex-wrap gap-2">
                {!data.stopped && (
                  <Button
                    disabled={save.isPending}
                    onClick={() => save.mutate({ token, scope: "channel" })}
                  >
                    {tr("Stop")} {tr(channelNames[data.channel])}
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={save.isPending}
                  onClick={() => save.mutate({ token, scope: "all" })}
                >
                  {tr("Stop all marketing messages")}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
