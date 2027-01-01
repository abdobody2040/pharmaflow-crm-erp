import { useState } from "react";
import { toast } from "sonner";
import { Field } from "@/components/FormField";
import { badgeTone } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import {
  isWebhookEvent,
  webhookEventKeys,
  webhookEvents,
  type WebhookEvent,
} from "@shared/integrations";
import { Choices, CopyLine, Empty, StopButton } from "./parts";

const events = webhookEventKeys.map(
  key => [key, webhookEvents[key].label] as const
);
const eventLabel = (type: string) =>
  type === "test"
    ? "Test message"
    : isWebhookEvent(type)
      ? webhookEvents[type].label
      : type;

export default function Webhooks() {
  const { tr, language } = useLanguage();
  const utils = trpc.useUtils();
  const endpoints = trpc.integrations.webhooks.list.useQuery();
  const messages = trpc.integrations.webhooks.deliveries.useQuery(undefined, {
    refetchInterval: 15_000,
  });
  const [name, setName] = useState("");
  const [endpointUrl, setEndpointUrl] = useState("");
  const [chosen, setChosen] = useState<WebhookEvent[]>([]);
  const [shown, setShown] = useState<{ id: string; secret: string }>();
  const onError = (error: { message: string }) =>
    void toast.error(tr(error.message));
  const refresh = async () => {
    await Promise.all([
      utils.integrations.webhooks.list.invalidate(),
      utils.integrations.webhooks.deliveries.invalidate(),
    ]);
  };
  const register = trpc.integrations.webhooks.register.useMutation({
    onSuccess: async result => {
      setShown(result);
      setName("");
      setEndpointUrl("");
      setChosen([]);
      await refresh();
    },
    onError,
  });
  const secret = trpc.integrations.webhooks.secret.useMutation({ onError });
  const setStatus = trpc.integrations.webhooks.setStatus.useMutation({
    onSuccess: refresh,
    onError,
  });
  const sent = {
    onSuccess: async ({ problem }: { problem: string | null }) => {
      if (problem)
        toast.error(`${tr("The message did not arrive.")} ${tr(problem)}`);
      else toast.success(tr("The message arrived."));
      await refresh();
    },
    onError,
  };
  const test = trpc.integrations.webhooks.dispatchTest.useMutation(sent);
  const resend = trpc.integrations.webhooks.resend.useMutation(sent);
  const change = (
    id: string,
    status: "active" | "paused" | "revoked",
    reason: string
  ) => setStatus.mutate({ id, status, reason });
  const active = endpoints.data?.filter(item => item.status !== "revoked");
  const nameOf = (id: string) =>
    endpoints.data?.find(item => item.id === id)?.name;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{tr("Automatic messages")}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {tr(
            "PharmaFlow tells the other system as soon as something changes, and tries again for two days if that system does not answer."
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        <form
          className="space-y-4"
          onSubmit={event => {
            event.preventDefault();
            register.mutate({ name, endpointUrl, eventTypes: chosen });
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input
                required
                minLength={2}
                maxLength={160}
                placeholder="Accounting program"
                value={name}
                onChange={event => setName(event.target.value)}
              />
            </Field>
            <Field label="Address that receives the messages">
              <Input
                required
                type="url"
                dir="ltr"
                maxLength={2048}
                placeholder="https://example.com/pharmaflow"
                value={endpointUrl}
                onChange={event => setEndpointUrl(event.target.value)}
              />
            </Field>
          </div>
          <Choices
            title="When to send a message"
            options={events}
            value={chosen}
            onChange={setChosen}
          />
          <Button
            disabled={
              name.trim().length < 2 ||
              !endpointUrl ||
              !chosen.length ||
              register.isPending
            }
          >
            {tr("Add address")}
          </Button>
        </form>

        {active?.map(endpoint => (
          <div key={endpoint.id} className="space-y-3 border-t pt-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-medium">
                  <span data-i18n-dynamic>{endpoint.name}</span>{" "}
                  <Badge className={`ms-1 ${badgeTone(endpoint.status)}`}>
                    {tr(endpoint.status)}
                  </Badge>
                </p>
                <p
                  className="break-all text-sm text-muted-foreground"
                  dir="ltr"
                >
                  {endpoint.endpointUrl}
                </p>
                <p className="mt-1 text-sm">
                  {(endpoint.eventTypes as string[])
                    .map(type => tr(eventLabel(type)))
                    .join(language === "ar" ? "، " : ", ")}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={secret.isPending}
                  onClick={() =>
                    secret.mutate(
                      { id: endpoint.id },
                      {
                        onSuccess: result =>
                          setShown({ id: endpoint.id, ...result }),
                      }
                    )
                  }
                >
                  {tr("Show secret")}
                </Button>
                {endpoint.status === "active" ? (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={test.isPending}
                      onClick={() => test.mutate({ id: endpoint.id })}
                    >
                      {tr("Send a test")}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        change(
                          endpoint.id,
                          "paused",
                          "Administrator paused webhook"
                        )
                      }
                    >
                      {tr("Pause")}
                    </Button>
                  </>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      change(
                        endpoint.id,
                        "active",
                        "Administrator reactivated webhook"
                      )
                    }
                  >
                    {tr("Resume")}
                  </Button>
                )}
                <StopButton
                  label="Remove"
                  title="Remove this address?"
                  description="It gets no more messages, and the waiting ones are not sent."
                  onConfirm={() =>
                    change(
                      endpoint.id,
                      "revoked",
                      "Administrator removed webhook"
                    )
                  }
                />
              </div>
            </div>
            {shown?.id === endpoint.id && (
              <div className="space-y-2 rounded-lg bg-muted p-4">
                <p className="text-sm">
                  {tr(
                    "The other system uses this secret to check that a message really came from PharmaFlow. Share it with nobody else."
                  )}
                </p>
                <CopyLine label="Signing secret" value={shown.secret} />
              </div>
            )}
          </div>
        ))}
        {active?.length === 0 && (
          <Empty>{tr("No address gets messages yet.")}</Empty>
        )}

        {!!messages.data?.length && (
          <div className="overflow-x-auto border-t pt-5">
            <h3 className="mb-3 text-sm font-medium">{tr("Last messages")}</h3>
            <table className="w-full min-w-[720px] text-start text-sm">
              <thead className="border-b text-muted-foreground">
                <tr>
                  {["Message", "To", "Time", "Status", ""].map(title => (
                    <th
                      key={title}
                      className="pb-3 pe-4 text-start font-normal"
                    >
                      {tr(title)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {messages.data.map(row => (
                  <tr key={row.id} className="border-b align-top last:border-0">
                    <td className="py-3 pe-4">
                      {tr(eventLabel(row.eventType))}
                    </td>
                    <td className="py-3 pe-4" data-i18n-dynamic>
                      {nameOf(row.endpointId)}
                    </td>
                    <td className="py-3 pe-4">
                      {row.createdAt.toLocaleString(
                        language === "ar" ? "ar-EG-u-nu-latn" : "en-GB",
                        { dateStyle: "medium", timeStyle: "short" }
                      )}
                    </td>
                    <td className="py-3 pe-4">
                      <Badge className={badgeTone(row.deliveryStatus)}>
                        {tr(row.deliveryStatus)}
                      </Badge>
                      {row.deliveryStatus !== "delivered" &&
                        row.responseSummary && (
                          <p className="mt-1 max-w-72 text-xs text-muted-foreground">
                            {tr(row.responseSummary)}
                            {row.attempts > 1 &&
                              ` · ${tr("Attempts")}: ${row.attempts}`}
                          </p>
                        )}
                    </td>
                    <td className="py-3 text-end">
                      {row.deliveryStatus === "failed" &&
                        active?.some(
                          item =>
                            item.id === row.endpointId &&
                            item.status === "active"
                        ) && (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={resend.isPending}
                            onClick={() => resend.mutate({ id: row.id })}
                          >
                            {tr("Send again")}
                          </Button>
                        )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
