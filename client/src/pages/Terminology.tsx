import { PageHeader } from "@/components/Page";
import { useState } from "react";
import { Archive, Save } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/_core/hooks/useAuth";
import { trpc } from "@/lib/trpc";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { AccessDenied } from "./Tenants";

const editors = ["admin", "manager"];
export default function TerminologyPage() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [form, setForm] = useState({
    termKey: "",
    englishTerm: "",
    arabicTerm: "",
    context: "",
  });
  const terms = trpc.terminology.list.useQuery(undefined, {
    enabled: Boolean(user),
  });
  const save = trpc.terminology.save.useMutation({
    onSuccess: async () => {
      toast.success("Terminology saved for this tenant.");
      setForm({ termKey: "", englishTerm: "", arabicTerm: "", context: "" });
      await utils.terminology.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const archive = trpc.terminology.archive.useMutation({
    onSuccess: () => {
      toast.success("Terminology entry archived.");
      utils.terminology.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  if (!user || !editors.includes(user.role)) return <AccessDenied />;
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    save.mutate({
      termKey: form.termKey,
      englishTerm: form.englishTerm,
      arabicTerm: form.arabicTerm,
      ...(form.context ? { context: form.context } : {}),
    });
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Specialized terminology"
        description="Maintain approved English and Arabic terms for this tenant’s field, clinical, commercial, and compliance vocabulary. Each change is tenant-scoped and audited."
      />
      <Card>
        <CardContent className="p-5">
          <h3 className="text-base font-medium">Add or update a term</h3>
          <form className="mt-5 grid gap-3 md:grid-cols-2" onSubmit={submit}>
            <Input
              required
              placeholder="Stable key, e.g. hcp"
              value={form.termKey}
              onChange={event =>
                setForm({
                  ...form,
                  termKey: event.target.value
                    .toLowerCase()
                    .replace(/\s+/g, "-"),
                })
              }
            />
            <Input
              required
              placeholder="English term"
              value={form.englishTerm}
              onChange={event =>
                setForm({ ...form, englishTerm: event.target.value })
              }
            />
            <Input
              required
              dir="rtl"
              placeholder="المصطلح العربي"
              value={form.arabicTerm}
              onChange={event =>
                setForm({ ...form, arabicTerm: event.target.value })
              }
            />
            <Input
              placeholder="Context (optional)"
              value={form.context}
              onChange={event =>
                setForm({ ...form, context: event.target.value })
              }
            />
            <p className="text-sm leading-6 text-muted-foreground md:col-span-2">
              Saving an existing key updates its active tenant-specific
              translation. Deactivation is an audited archive action, not a hard
              delete.
            </p>
            <Button className="md:col-span-2" disabled={save.isPending}>
              <Save className="h-4 w-4" />
              {save.isPending ? "Saving terminology…" : "Save terminology"}
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="p-5">
          <h3 className="text-base font-medium">Active tenant terms</h3>
          {terms.isLoading ? (
            <p className="mt-4 text-sm text-muted-foreground">
              Loading terminology…
            </p>
          ) : terms.data?.length ? (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-start text-xs text-muted-foreground">
                  <tr>
                    <th className="p-2">Key</th>
                    <th className="p-2">English</th>
                    <th className="p-2">العربية</th>
                    <th className="p-2">Context</th>
                    <th className="p-2" />
                  </tr>
                </thead>
                <tbody>
                  {terms.data.map(term => (
                    <tr key={term.id} className="border-t border-border">
                      <td data-i18n-dynamic className="p-2 font-mono text-xs">
                        {term.termKey}
                      </td>
                      <td data-i18n-dynamic className="p-2">
                        {term.englishTerm}
                      </td>
                      <td className="p-2" dir="rtl">
                        {term.arabicTerm}
                      </td>
                      <td className="p-2 text-muted-foreground">
                        {term.context ?? "—"}
                      </td>
                      <td className="p-2 text-end">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={archive.isPending}
                          onClick={() => archive.mutate({ id: term.id })}
                        >
                          <Archive className="h-3.5 w-3.5" />
                          Archive
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="mt-4 rounded-lg bg-muted p-5 text-sm text-muted-foreground">
              No specialized terms have been configured for this tenant.
            </p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
