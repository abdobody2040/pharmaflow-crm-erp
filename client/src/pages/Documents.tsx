import { PageHeader, Stat, badgeTone } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDate } from "@/lib/locale";
import { trpc } from "@/lib/trpc";
import { Archive, FilePlus2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import {
  documentTypes,
  maxDocumentBytes,
} from "@shared/documents";

const classifications = [
  "general",
  "quality",
  "hr",
  "commercial",
  "compliance",
] as const;
const dateInput = () =>
  new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
type Form = {
  documentNumber: string;
  title: string;
  fileName: string;
  fileBase64: string;
  classification: (typeof classifications)[number];
  retentionDate: string;
};
const blank = (): Form => ({
  documentNumber: "",
  title: "",
  fileName: "",
  fileBase64: "",
  classification: "general",
  retentionDate: dateInput(),
});

export default function DocumentsPage() {
  const { user } = useAuth();
  const canEdit = ["admin", "manager", "hr"].includes(user?.role ?? "");
  const docs = trpc.documents.list.useQuery();
  const utils = trpc.useUtils();
  const { tr } = useLanguage();
  // A file field can only be emptied by drawing it again.
  const [fileInput, setFileInput] = useState(0);
  const [form, setForm] = useState<Form>(blank);
  const [versionOf, setVersionOf] = useState<{
    id: string;
    documentNumber: string;
    nextVersion: number;
  } | null>(null);
  const refresh = () => utils.documents.list.invalidate();
  const reset = () => {
    setForm(blank());
    setVersionOf(null);
    setFileInput(current => current + 1);
    refresh();
  };
  const onError = (error: { message: string }) =>
    toast.error(tr(error.message));
  const chooseFile = async (file?: File) => {
    let fileBase64 = "";
    if (file && file.size > maxDocumentBytes)
      toast.error(tr("The file must be 10 MB or smaller."));
    else if (file)
      fileBase64 = await new Promise<string>(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.readAsDataURL(file);
      });
    setForm(current => ({
      ...current,
      fileBase64,
      fileName: file?.name ?? "",
    }));
  };
  const register = trpc.documents.register.useMutation({
    onSuccess: reset,
    onError,
  });
  const createVersion = trpc.documents.createVersion.useMutation({
    onSuccess: reset,
    onError,
  });
  const activate = trpc.documents.activate.useMutation({ onSuccess: refresh });
  const archive = trpc.documents.archive.useMutation({ onSuccess: refresh });
  const submit = () => {
    const payload = {
      ...form,
      retentionDate: new Date(`${form.retentionDate}T00:00:00Z`),
    };
    if (versionOf)
      createVersion.mutate({ ...payload, previousVersionId: versionOf.id });
    else register.mutate(payload);
  };
  const valid =
    form.title.trim().length >= 2 &&
    form.fileBase64 !== "" &&
    (!versionOf ? form.documentNumber.trim().length >= 2 : true);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Document register"
        description="A tenant-owned register for operational documents, independent of presentation content. Each replacement becomes a new version while older evidence remains retained."
      />
      <div className="grid gap-4 md:grid-cols-3">
        <Stat label="Registered versions" value={docs.data?.length ?? 0} />
        <Stat
          label="Active records"
          value={
            docs.data?.filter(item => item.status === "active").length ?? 0
          }
        />
        <Stat
          label="Historical versions"
          value={
            docs.data?.filter(item => item.status === "superseded").length ?? 0
          }
        />
      </div>
      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              {versionOf
                ? `Register version ${versionOf.nextVersion} for ${versionOf.documentNumber}`
                : "Register a document"}
            </CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            {!versionOf && (
              <div className="space-y-1.5">
                <Label>Document number</Label>
                <Input
                  placeholder="QMS-001"
                  value={form.documentNumber}
                  onChange={event =>
                    setForm(current => ({
                      ...current,
                      documentNumber: event.target.value.toUpperCase(),
                    }))
                  }
                />
              </div>
            )}
            <div className="space-y-1.5">
              <Label>Title</Label>
              <Input
                placeholder="Policy or procedure title"
                value={form.title}
                onChange={event =>
                  setForm(current => ({
                    ...current,
                    title: event.target.value,
                  }))
                }
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="document-file">File</Label>
              <Input
                key={fileInput}
                id="document-file"
                type="file"
                accept={Object.keys(documentTypes)
                  .map(extension => `.${extension}`)
                  .join(",")}
                onChange={event => void chooseFile(event.target.files?.[0])}
              />
              <p className="text-xs text-muted-foreground">
                {tr("PDF, Word, Excel or a picture, up to 10 MB.")}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label>Classification</Label>
              <Select
                value={form.classification}
                onValueChange={classification =>
                  setForm(current => ({
                    ...current,
                    classification: classification as Form["classification"],
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {classifications.map(value => (
                    <SelectItem key={value} value={value}>
                      {value}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Retention date</Label>
              <Input
                type="date"
                value={form.retentionDate}
                onChange={event =>
                  setForm(current => ({
                    ...current,
                    retentionDate: event.target.value,
                  }))
                }
              />
            </div>
            <div className="flex items-end gap-2">
              <Button
                className="flex-1"
                disabled={
                  !valid || register.isPending || createVersion.isPending
                }
                onClick={submit}
              >
                <FilePlus2 className="h-4 w-4" />
                {versionOf ? "Create version" : "Register"}
              </Button>
              {versionOf && (
                <Button
                  variant="outline"
                  onClick={() => {
                    setVersionOf(null);
                    setForm(blank());
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">
            Versioned document evidence
          </CardTitle>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <table className="w-full min-w-[880px] text-start text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>
                <th className="pb-3">Document</th>
                <th className="pb-3">Version</th>
                <th className="pb-3">Classification</th>
                <th className="pb-3">Retention</th>
                <th className="pb-3">Status</th>
                <th className="pb-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {(docs.data ?? []).map(item => (
                <tr className="border-b last:border-0" key={item.id}>
                  <td className="py-4">
                    <p className="font-medium">{item.title}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {item.documentNumber} ·{" "}
                      {item.fileUrl ? (
                        <a
                          className="text-primary underline"
                          href={item.fileUrl}
                          // Office files are downloaded, so they get their own name back.
                          download={
                            /\.(docx|xlsx)$/i.test(item.fileName)
                              ? item.fileName
                              : undefined
                          }
                          target="_blank"
                          rel="noreferrer"
                          data-i18n-dynamic="true"
                        >
                          {item.fileName}
                        </a>
                      ) : (
                        item.fileName
                      )}
                    </p>
                  </td>
                  <td className="py-4">
                    v{item.version}
                    {item.previousVersionId && (
                      <span className="ms-2 text-xs text-muted-foreground">
                        versioned
                      </span>
                    )}
                  </td>
                  <td className="py-4 capitalize">{item.classification}</td>
                  <td className="py-4 text-muted-foreground">
                    {formatDate(item.retentionDate)}
                  </td>
                  <td className="py-4">
                    <Badge className={`capitalize ${badgeTone(item.status)}`}>
                      {item.status}
                    </Badge>
                  </td>
                  <td className="py-4">
                    <div className="flex gap-2">
                      {canEdit && item.status !== "archived" && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setVersionOf({
                              id: item.id,
                              documentNumber: item.documentNumber,
                              nextVersion: item.version + 1,
                            });
                            setForm(current => ({
                              ...current,
                              documentNumber: item.documentNumber,
                              title: item.title,
                              classification: item.classification,
                              retentionDate: new Date(item.retentionDate)
                                .toISOString()
                                .slice(0, 10),
                            }));
                          }}
                        >
                          New version
                        </Button>
                      )}
                      {canEdit &&
                        item.status !== "active" &&
                        item.status !== "archived" && (
                          <Button
                            size="sm"
                            onClick={() =>
                              activate.mutate({
                                id: item.id,
                                reason: "Approved version activated",
                              })
                            }
                          >
                            Activate
                          </Button>
                        )}
                      {canEdit && item.status !== "archived" && (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            archive.mutate({
                              id: item.id,
                              reason: "Record archived by document controller",
                            })
                          }
                        >
                          <Archive className="h-4 w-4" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
              {!docs.data?.length && (
                <tr>
                  <td
                    colSpan={6}
                    className="py-12 text-center text-muted-foreground"
                  >
                    No managed documents are registered for this tenant.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
    </div>
  );
}
