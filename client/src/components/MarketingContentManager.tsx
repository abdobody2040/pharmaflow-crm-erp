import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { trpc } from "@/lib/trpc";
import { FileUp, LibraryBig } from "lucide-react";
import { ChangeEvent, FormEvent, useState } from "react";
import { toast } from "sonner";

const tone = (status: string) =>
  status === "approved"
    ? "bg-[#e9f8f2] text-[#147d66]"
    : status === "draft"
      ? "bg-[#eef2ff] text-[#5865cf]"
      : "bg-[#fff2ed] text-[#b7594f]";

export default function MarketingContentManager() {
  const utils = trpc.useUtils();
  const [content, setContent] = useState({
    title: "",
    description: "",
    contentType: "html" as "pdf" | "image" | "video" | "html" | "link",
    body: "",
    version: "1.0",
    assetDataUrl: "",
  });
  const contents = trpc.marketing.content.list.useQuery({
    includeUnapproved: true,
  });
  const create = trpc.marketing.content.create.useMutation({
    onSuccess: () => {
      toast.success("CLM content saved as a draft");
      setContent({
        title: "",
        description: "",
        contentType: "html",
        body: "",
        version: "1.0",
        assetDataUrl: "",
      });
      utils.marketing.content.list.invalidate();
    },
    onError: error => toast.error(error.message),
  });
  const review = trpc.marketing.content.review.useMutation({
    onSuccess: () => utils.marketing.content.list.invalidate(),
    onError: error => toast.error(error.message),
  });
  const assetFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (
      !/^(application\/pdf|image\/(png|jpeg|webp)|video\/mp4)$/.test(file.type)
    )
      return toast.error(
        "Use PDF, PNG, JPEG, WEBP, or MP4 approved-content files"
      );
    if (file.size > 10 * 1024 * 1024)
      return toast.error("Approved-content files must be 10 MB or smaller");
    const reader = new FileReader();
    reader.onload = () =>
      setContent(current => ({
        ...current,
        assetDataUrl: String(reader.result),
      }));
    reader.readAsDataURL(file);
  };
  const requiresAsset = ["pdf", "image", "video"].includes(content.contentType);
  return (
    <div className="grid gap-5 xl:grid-cols-[.75fr_1.25fr]">
      <Card>
        <CardContent className="p-5">
          <div className="flex items-center gap-2">
            <LibraryBig className="h-5 w-5 text-[#b96b22]" />
            <h3 className="font-bold">Approved-content draft</h3>
          </div>
          <form
            className="mt-4 space-y-3"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              create.mutate({
                title: content.title,
                description: content.description || undefined,
                contentType: content.contentType,
                body: content.body || undefined,
                version: content.version,
                assetDataUrl: content.assetDataUrl || undefined,
              });
            }}
          >
            <Input
              required
              value={content.title}
              onChange={event =>
                setContent(current => ({
                  ...current,
                  title: event.target.value,
                }))
              }
              placeholder="Content title"
            />
            <div className="grid grid-cols-2 gap-3">
              <select
                value={content.contentType}
                onChange={event =>
                  setContent(current => ({
                    ...current,
                    contentType: event.target
                      .value as typeof content.contentType,
                    assetDataUrl: "",
                  }))
                }
                className="h-10 rounded-md border px-3 text-sm"
              >
                <option value="html">HTML / talking point</option>
                <option value="link">External approved link</option>
                <option value="pdf">PDF detail aid</option>
                <option value="image">Image detail aid</option>
                <option value="video">Video detail aid</option>
              </select>
              <Input
                required
                value={content.version}
                onChange={event =>
                  setContent(current => ({
                    ...current,
                    version: event.target.value,
                  }))
                }
                placeholder="Version"
              />
            </div>
            <Textarea
              value={content.description}
              onChange={event =>
                setContent(current => ({
                  ...current,
                  description: event.target.value,
                }))
              }
              placeholder="Description"
            />
            {requiresAsset ? (
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed p-3 text-sm text-slate-600">
                <FileUp className="h-4 w-4" />
                {content.assetDataUrl
                  ? "Approved asset attached"
                  : "Attach approved asset (max 10 MB)"}
                <input
                  className="hidden"
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp,video/mp4"
                  onChange={assetFile}
                />
              </label>
            ) : (
              <Textarea
                required
                value={content.body}
                onChange={event =>
                  setContent(current => ({
                    ...current,
                    body: event.target.value,
                  }))
                }
                placeholder={
                  content.contentType === "link"
                    ? "Approved URL"
                    : "Approved talking points"
                }
              />
            )}
            <Button
              className="w-full bg-[#b96b22] hover:bg-[#985010]"
              disabled={
                create.isPending || (requiresAsset && !content.assetDataUrl)
              }
            >
              Save for review
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardContent className="p-5">
          <h3 className="font-bold">CLM library</h3>
          <div className="mt-4 space-y-3">
            {contents.data?.length ? (
              contents.data.map(item => (
                <div
                  key={item.id}
                  className="rounded-xl border border-slate-100 p-4"
                >
                  <div className="flex justify-between gap-3">
                    <div>
                      <p className="font-semibold">{item.title}</p>
                      <p className="mt-1 text-xs text-slate-500">
                        {item.contentType} · version {item.version}
                        {item.assetUrl ? " · asset attached" : ""}
                      </p>
                    </div>
                    <Badge className={tone(item.status)}>{item.status}</Badge>
                  </div>
                  <p className="mt-2 line-clamp-2 text-sm text-slate-600">
                    {item.description ?? item.body}
                  </p>
                  <div className="mt-3 flex gap-2">
                    {item.status === "draft" && (
                      <>
                        <Button
                          size="sm"
                          className="bg-[#147d66]"
                          onClick={() =>
                            review.mutate({ id: item.id, status: "approved" })
                          }
                        >
                          Approve
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            review.mutate({ id: item.id, status: "rejected" })
                          }
                        >
                          Reject
                        </Button>
                      </>
                    )}
                    {item.status === "approved" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          review.mutate({ id: item.id, status: "retired" })
                        }
                      >
                        Retire
                      </Button>
                    )}
                  </div>
                </div>
              ))
            ) : (
              <p className="py-10 text-center text-sm text-slate-400">
                No content items are available.
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
