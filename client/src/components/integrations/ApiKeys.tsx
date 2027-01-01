import { useState } from "react";
import { toast } from "sonner";
import { Field, selectClass } from "@/components/FormField";
import { badgeTone } from "@/components/Page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import { apiScopes, type ApiScope } from "@shared/integrations";
import { Choices, CopyLine, Empty, StopButton } from "./parts";

const scopes = Object.entries(apiScopes) as [ApiScope, string][];
const day = 24 * 60 * 60 * 1000;

export default function ApiKeys() {
  const { tr, language } = useLanguage();
  const utils = trpc.useUtils();
  const keys = trpc.integrations.apiKeys.list.useQuery();
  const [label, setLabel] = useState("");
  const [chosen, setChosen] = useState<ApiScope[]>([]);
  const [days, setDays] = useState("");
  const [issued, setIssued] = useState("");
  const onError = (error: { message: string }) =>
    void toast.error(tr(error.message));
  const refresh = () => utils.integrations.apiKeys.list.invalidate();
  const issue = trpc.integrations.apiKeys.issue.useMutation({
    onSuccess: async ({ apiKey }) => {
      setIssued(apiKey);
      setLabel("");
      setChosen([]);
      await refresh();
    },
    onError,
  });
  const revoke = trpc.integrations.apiKeys.revoke.useMutation({
    onSuccess: refresh,
    onError,
  });
  const date = (value: Date | null) =>
    value
      ? value.toLocaleString(language === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "—";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{tr("Connection keys")}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {tr(
            "Another system uses a key to read from PharmaFlow or write to it. Give each system its own key, with only what it needs."
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-6">
        <form
          className="space-y-4"
          onSubmit={event => {
            event.preventDefault();
            issue.mutate({
              label,
              scopes: chosen,
              expiresAt: days
                ? new Date(Date.now() + Number(days) * day)
                : undefined,
            });
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="System name">
              <Input
                required
                minLength={2}
                maxLength={160}
                placeholder="Online shop"
                value={label}
                onChange={event => setLabel(event.target.value)}
              />
            </Field>
            <Field label="Works until">
              <select
                className={selectClass}
                value={days}
                onChange={event => setDays(event.target.value)}
              >
                <option value="">{tr("You stop it")}</option>
                <option value="90">{tr("90 days from now")}</option>
                <option value="365">{tr("One year from now")}</option>
              </select>
            </Field>
          </div>
          <Choices
            title="What it may do"
            options={scopes}
            value={chosen}
            onChange={setChosen}
          />
          <Button
            disabled={
              label.trim().length < 2 || !chosen.length || issue.isPending
            }
          >
            {tr("Create key")}
          </Button>
        </form>
        {issued && (
          <div className="space-y-2 rounded-lg bg-warning-soft p-4">
            <p className="text-sm font-medium text-warning">
              {tr("Copy the key now. It is not shown again.")}
            </p>
            <CopyLine label="New key" value={issued} />
          </div>
        )}
        {keys.data?.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-start text-sm">
              <thead className="border-b text-muted-foreground">
                <tr>
                  {["System", "What it may do", "Last used", "Status", ""].map(
                    title => (
                      <th
                        key={title}
                        className="pb-3 pe-4 text-start font-normal"
                      >
                        {tr(title)}
                      </th>
                    )
                  )}
                </tr>
              </thead>
              <tbody>
                {keys.data.map(key => (
                  <tr key={key.id} className="border-b align-top last:border-0">
                    <td className="py-4 pe-4">
                      <p className="font-medium" data-i18n-dynamic>
                        {key.label}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        <bdi dir="ltr" className="font-mono">
                          {key.keyPrefix}…
                        </bdi>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {tr("Created by")}{" "}
                        <span data-i18n-dynamic>{key.issuerName}</span>
                        {key.issuerStatus !== "active" &&
                          ` (${tr("account is stopped")})`}
                      </p>
                    </td>
                    <td className="max-w-72 py-4 pe-4">
                      {(key.scopes as string[])
                        .map(scope => tr(apiScopes[scope as ApiScope] ?? scope))
                        .join(language === "ar" ? "، " : ", ")}
                    </td>
                    <td className="py-4 pe-4">{date(key.lastUsedAt)}</td>
                    <td className="py-4 pe-4">
                      <Badge className={badgeTone(key.status)}>
                        {tr(key.status)}
                      </Badge>
                      {key.status === "active" && key.expiresAt && (
                        <p className="mt-1 text-xs text-muted-foreground">
                          {tr("Until")} {date(key.expiresAt)}
                        </p>
                      )}
                    </td>
                    <td className="py-4 text-end">
                      {key.status === "active" && (
                        <StopButton
                          label="Stop key"
                          title="Stop this key?"
                          description="The system that uses it loses its connection at once. A stopped key cannot be started again."
                          onConfirm={() =>
                            revoke.mutate({
                              id: key.id,
                              reason: "Administrator revoked integration key",
                            })
                          }
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          keys.data && <Empty>{tr("No system is connected yet.")}</Empty>
        )}
      </CardContent>
    </Card>
  );
}
