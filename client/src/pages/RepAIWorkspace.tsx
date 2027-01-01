import { PageHeader } from "@/components/Page";
import { useAuth } from "@/_core/hooks/useAuth";
import NoteRemarks from "@/components/NoteRemarks";
import VisitBrief from "@/components/VisitBrief";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { Mic, Search } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AccessDenied } from "./Tenants";

const roles = ["admin", "manager", "rep"];
type Draft = {
  id: string;
  objective: string;
  productsDiscussed: string[];
  samplesGiven: string[];
  nextSteps: string;
  confidence: number;
};

export default function RepAIWorkspace() {
  const { user } = useAuth();
  const utils = trpc.useUtils();
  const [query, setQuery] = useState("");
  const [account, setAccount] = useState<{ id: string; name: string } | null>(
    null
  );
  const [note, setNote] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [objective, setObjective] = useState("");
  const [products, setProducts] = useState("");
  const [nextSteps, setNextSteps] = useState("");
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const accounts = trpc.rep.hcpLookup.useQuery(
    { query },
    { enabled: !!user && roles.includes(user.role) }
  );
  const priorities = trpc.ai.nextBestAction.list.useQuery(undefined, {
    enabled: !!user && roles.includes(user.role),
  });
  const generatePriorities = trpc.ai.nextBestAction.generate.useMutation({
    onSuccess: async () => {
      await utils.ai.nextBestAction.list.invalidate();
      toast.success("Priority list refreshed with account evidence.");
    },
    onError: error => toast.error(error.message),
  });
  const generate = trpc.ai.callAssist.generate.useMutation({
    onSuccess: result => {
      const next = result.draft;
      setDraft({ id: result.id, ...next });
      setObjective(next.objective);
      setProducts(next.productsDiscussed.join(", "));
      setNextSteps(next.nextSteps);
      toast.success("Structured AI draft is ready for review.");
    },
    onError: error => toast.error(error.message),
  });
  const transcribe = trpc.ai.callAssist.transcribe.useMutation({
    onSuccess: result => {
      setNote(current => `${current}${current ? "\n" : ""}${result.text}`);
      toast.success("Dictation transcribed into your private draft.");
    },
    onError: error => toast.error(error.message),
  });
  const accept = trpc.ai.callAssist.setStatus.useMutation();
  const visit = trpc.rep.syncVisit.useMutation({
    onSuccess: () => {
      toast.success(
        "Reviewed visit recorded through the immutable evidence path."
      );
      setDraft(null);
      setNote("");
    },
    onError: error => toast.error(error.message),
  });
  if (!user || !roles.includes(user.role)) return <AccessDenied />;
  const choose = (item: { id: string; name: string }) => {
    setAccount(item);
    setDraft(null);
  };
  const dictate = async () => {
    if (recording && recorder.current) return recorder.current.stop();
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    )
      return toast.error("This browser does not support dictated notes.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const next = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported("audio/webm")
          ? "audio/webm"
          : undefined,
      });
      const parts: BlobPart[] = [];
      next.ondataavailable = event => {
        if (event.data.size) parts.push(event.data);
      };
      next.onstop = () => {
        setRecording(false);
        stream.getTracks().forEach(track => track.stop());
        const blob = new Blob(parts, { type: next.mimeType || "audio/webm" });
        if (blob.size > 16 * 1024 * 1024)
          return toast.error("Dictation exceeds the 16MB transcription limit.");
        const reader = new FileReader();
        reader.onload = () => {
          const audioBase64 = String(reader.result).split(",")[1];
          if (audioBase64)
            transcribe.mutate({
              audioBase64,
              mimeType: (blob.type || "audio/webm") as "audio/webm",
            });
        };
        reader.readAsDataURL(blob);
      };
      recorder.current = next;
      next.start();
      setRecording(true);
    } catch {
      toast.error("Microphone access is required for dictated notes.");
    }
  };
  const recordReviewedVisit = async () => {
    if (!account || !draft) return;
    try {
      await accept.mutateAsync({ id: draft.id, status: "accepted" });
      visit.mutate({
        clientMutationId: crypto.randomUUID(),
        accountId: account.id,
        accountName: account.name,
        objective,
        productsDiscussed: products
          .split(",")
          .map(value => value.trim())
          .filter(Boolean),
        nextSteps: nextSteps || undefined,
        occurredAt: new Date(),
      });
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Unable to accept AI draft"
      );
    }
  };
  return (
    <div className="space-y-6">
      <PageHeader
        title="Call assistant and account priorities"
        description="Dictate or type your note, review every AI-filled field, then explicitly record the visit through the normal immutable workflow."
      />
      <div className="grid gap-5 xl:grid-cols-[.8fr_1.2fr]">
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">Select an HCP</h3>
            <Input
              value={query}
              onChange={event => setQuery(event.target.value)}
              className="mt-4"
              placeholder="Search HCP or account"
            />
            <div className="mt-3 max-h-64 space-y-2 overflow-auto">
              {accounts.data?.map(item => (
                <button
                  key={item.id}
                  onClick={() => choose({ id: item.id, name: item.name })}
                  className={`w-full rounded-lg border p-3 text-start ${account?.id === item.id ? "border-primary bg-success-soft" : "border-border hover:bg-muted"}`}
                >
                  <p className="text-sm font-medium">{item.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {item.accountType} · {item.specialty ?? "General"}
                  </p>
                </button>
              ))}
            </div>
            <div className="mt-6 flex items-center justify-between">
              <h3 className="text-base font-medium">This week’s priorities</h3>
              <Button
                size="sm"
                disabled={generatePriorities.isPending}
                onClick={() => generatePriorities.mutate()}
              >
                Refresh
              </Button>
            </div>
            <div className="mt-3 space-y-2">
              {priorities.data?.slice(0, 4).map(item => (
                <div
                  key={item.id}
                  className="rounded-lg border border-border p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs leading-5 text-secondary-foreground">
                      {item.recommendation}
                    </p>
                    <span className="text-sm font-medium tabular-nums">
                      {item.score}
                    </span>
                  </div>
                </div>
              )) ?? (
                <p className="py-4 text-center text-sm text-muted-foreground">
                  Refresh priorities to rank current accounts.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <h3 className="text-base font-medium">AI call assistant</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {account
                ? `Drafting for ${account.name}.`
                : "Select an HCP before structuring a note."}
            </p>
            {account && (
              <div className="mt-4">
                <VisitBrief accountId={account.id} />
              </div>
            )}
            <textarea
              value={note}
              onChange={event => setNote(event.target.value)}
              className="mt-4 min-h-32 w-full rounded-lg border border-border p-3 text-sm"
              placeholder="Type freeform discussion notes or start dictation…"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={dictate}
                disabled={transcribe.isPending}
                className={
                  recording
                    ? "border-destructive/25 bg-danger-soft text-destructive"
                    : undefined
                }
              >
                <Mic className="h-4 w-4" />
                {recording
                  ? "Stop dictation"
                  : transcribe.isPending
                    ? "Transcribing…"
                    : "Dictate note"}
              </Button>
              <Button
                type="button"
                disabled={
                  !account || note.trim().length < 10 || generate.isPending
                }
                onClick={() =>
                  account && generate.mutate({ note, accountId: account.id })
                }
              >
                {generate.isPending ? "Structuring…" : "Structure note"}
              </Button>
            </div>
            {draft && (
              <div className="mt-5 rounded-lg border bg-muted p-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium">Reviewable draft</p>
                  <span className="text-sm text-muted-foreground">
                    {draft.confidence}% confidence
                  </span>
                </div>
                <div className="mt-4 grid gap-3">
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    Objective
                    <textarea
                      value={objective}
                      onChange={event => setObjective(event.target.value)}
                      className="min-h-20 rounded-lg border bg-card p-3 text-sm font-normal text-secondary-foreground"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    Products discussed
                    <Input
                      value={products}
                      onChange={event => setProducts(event.target.value)}
                      className="bg-card text-sm font-normal text-secondary-foreground"
                    />
                  </label>
                  <div className="rounded-lg border border-warning/25 bg-warning-soft p-3">
                    <p className="text-xs font-medium text-warning">
                      Sample mentions
                    </p>
                    <p className="mt-1 text-sm text-warning">
                      {draft.samplesGiven.length
                        ? draft.samplesGiven.join(", ")
                        : "No samples mentioned."}
                    </p>
                    <p className="mt-1 text-xs text-warning">
                      Record actual product, lot, and quantity in Sample
                      Inventory; AI mentions never create sample transactions.
                    </p>
                  </div>
                  <label className="grid gap-1 text-xs font-medium text-muted-foreground">
                    Next steps
                    <textarea
                      value={nextSteps}
                      onChange={event => setNextSteps(event.target.value)}
                      className="min-h-20 rounded-lg border bg-card p-3 text-sm font-normal text-secondary-foreground"
                    />
                  </label>
                  <NoteRemarks
                    note={[objective, nextSteps].filter(Boolean).join("\n")}
                    accountId={account?.id}
                  />
                </div>
                <Button
                  className="mt-4"
                  disabled={accept.isPending || visit.isPending}
                  onClick={recordReviewedVisit}
                >
                  Accept and record reviewed visit
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
