import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";

const services = [
  [
    "Google Calendar",
    "https://calendar.google.com/calendar/r/settings/addbyurl",
  ],
  ["Outlook", "https://outlook.office.com/calendar/addcalendar"],
] as const;

/** Shows planned visits in the calendar the person already uses. */
export default function CalendarLink() {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  const status = trpc.rep.calendar.status.useQuery();
  const [address, setAddress] = useState("");
  const onError = (error: { message: string }) => {
    toast.error(tr(error.message));
  };
  const refresh = () => utils.rep.calendar.status.invalidate();
  const create = trpc.rep.calendar.create.useMutation({
    onSuccess: async ({ path }) => {
      setAddress(new URL(path, window.location.origin).href);
      await refresh();
    },
    onError,
  });
  const turnOff = trpc.rep.calendar.turnOff.useMutation({
    onSuccess: async () => {
      setAddress("");
      await refresh();
    },
    onError,
  });
  const copy = () =>
    navigator.clipboard.writeText(address).then(
      () => toast.success(tr("Copied")),
      () => toast.error(tr("Select the address and copy it."))
    );
  const active = status.data?.active;
  return (
    <Card>
      <CardContent className="space-y-3 p-5">
        <h3 className="text-base font-medium">
          {tr("My visits in Google Calendar or Outlook")}
        </h3>
        <p className="text-sm text-muted-foreground">
          {tr(
            "Create a private address and add it to your calendar once. Your planned visits then appear there and follow later changes. The calendar service decides how often it refreshes, sometimes only once a day."
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          {tr(
            "Customer names, addresses and visit objectives are sent to that service. Do not share the address: whoever has it can read your visits."
          )}
        </p>
        {address && (
          <>
            <div className="flex flex-wrap gap-2">
              <Input
                readOnly
                dir="ltr"
                className="min-w-52 flex-1"
                aria-label={tr("Calendar address")}
                value={address}
                onFocus={event => event.target.select()}
              />
              <Button onClick={() => void copy()}>{tr("Copy")}</Button>
            </div>
            <p className="text-sm">
              {tr(
                "Copy it now, because it is not shown again. Then open your calendar and choose to add a calendar from a web address:"
              )}
            </p>
            <div className="flex flex-wrap gap-4 text-sm">
              {services.map(([name, href]) => (
                <a
                  key={name}
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-primary underline"
                >
                  {name}
                </a>
              ))}
            </div>
          </>
        )}
        {active && !address && (
          <p className="text-sm">
            {tr(
              "Your address is on. A new address stops the old one, so add it to your calendar again."
            )}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            disabled={create.isPending || !status.data}
            onClick={() => create.mutate()}
          >
            {active ? tr("Create a new address") : tr("Create address")}
          </Button>
          {active && (
            <Button
              variant="outline"
              disabled={turnOff.isPending}
              onClick={() => turnOff.mutate()}
            >
              {tr("Turn off")}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
