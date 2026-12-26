import { useAuth } from "@/_core/hooks/useAuth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { trpc } from "@/lib/trpc";
import { Bot, Mic, Search, ShieldCheck, Sparkles } from "lucide-react";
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
      <section className="rounded-3xl bg-[#10203d] p-6 text-white sm:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.15em] text-[#63e1ba]">
              Rep intelligence
            </p>
            <h2 className="mt-2 text-3xl font-bold tracking-[-.04em]">
              Call assistant and account priorities
            </h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
              Dictate or type your note, review every AI-filled field, then
              explicitly record the visit through the normal immutable workflow.
            </p>
          </div>
          <Badge className="h-fit border border-[#5ee1bb]/25 bg-[#173357] px-3 py-2 text-[#b9f4df]">
            <ShieldCheck className="mr-2 h-4 w-4" />
            Human review required
          </Badge>
        </div>
      </section>
      <div className="grid gap-5 xl:grid-cols-[.8fr_1.2fr]">
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center gap-2">
              <Search className="h-5 w-5 text-[#178066]" />
              <h3 className="font-bold">Select an HCP</h3>
            </div>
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
                  className={`w-full rounded-xl border p-3 text-left ${account?.id === item.id ? "border-[#35a98a] bg-[#effcf6]" : "border-slate-100 hover:bg-slate-50"}`}
                >
                  <p className="text-sm font-semibold">{item.name}</p>
                  <p className="mt-1 text-xs text-slate-500">
                    {item.accountType} · {item.specialty ?? "General"}
                  </p>
                </button>
              ))}
            </div>
            <div className="mt-6 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-[#5865cf]" />
                <h3 className="font-bold">This week’s priorities</h3>
              </div>
              <Button
                size="sm"
                className="bg-[#5865cf] hover:bg-[#474fa7]"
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
                  className="rounded-xl border border-slate-100 p-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <p className="text-xs leading-5 text-slate-600">
                      {item.recommendation}
                    </p>
                    <Badge className="border-0 bg-[#eef0ff] text-[#5865cf]">
                      {item.score}
                    </Badge>
                  </div>
                </div>
              )) ?? (
                <p className="py-4 text-center text-sm text-slate-400">
                  Refresh priorities to rank current accounts.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5">
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-[#5865cf]" />
              <h3 className="font-bold">AI call assistant</h3>
            </div>
            <p className="mt-2 text-sm text-slate-500">
              {account
                ? `Drafting for ${account.name}.`
                : "Select an HCP before structuring a note."}
            </p>
            <textarea
              value={note}
              onChange={event => setNote(event.target.value)}
              className="mt-4 min-h-32 w-full rounded-xl border border-slate-200 p-3 text-sm"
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
                    ? "border-red-300 bg-red-50 text-red-700"
                    : "border-[#bac5fc] text-[#4e59b4]"
                }
              >
                <Mic className="mr-2 h-4 w-4" />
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
                className="bg-[#5865cf] hover:bg-[#474fa7]"
                onClick={() =>
                  account && generate.mutate({ note, accountId: account.id })
                }
              >
                {generate.isPending ? "Structuring…" : "Structure note"}
              </Button>
            </div>
            {draft && (
              <div className="mt-5 rounded-2xl border border-[#d6dcff] bg-[#f7f8ff] p-4">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-semibold">Reviewable draft</p>
                  <Badge className="border-0 bg-[#e7ebff] text-[#4e59b4]">
                    {draft.confidence}% confidence
                  </Badge>
                </div>
                <div className="mt-4 grid gap-3">
                  <label className="grid gap-1 text-xs font-bold uppercase tracking-wider text-slate-500">
                    Objective
                    <textarea
                      value={objective}
                      onChange={event => setObjective(event.target.value)}
                      className="min-h-20 rounded-lg border bg-white p-3 text-sm font-normal normal-case tracking-normal text-slate-700"
                    />
                  </label>
                  <label className="grid gap-1 text-xs font-bold uppercase tracking-wider text-slate-500">
                    Products discussed
                    <Input
                      value={products}
                      onChange={event => setProducts(event.target.value)}
                      className="bg-white text-sm font-normal normal-case tracking-normal text-slate-700"
                    />
                  </label>
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-amber-800">
                      Sample mentions
                    </p>
                    <p className="mt-1 text-sm text-amber-950">
                      {draft.samplesGiven.length
                        ? draft.samplesGiven.join(", ")
                        : "No samples mentioned."}
                    </p>
                    <p className="mt-1 text-xs text-amber-800">
                      Record actual product, lot, and quantity in Sample
                      Inventory; AI mentions never create sample transactions.
                    </p>
                  </div>
                  <label className="grid gap-1 text-xs font-bold uppercase tracking-wider text-slate-500">
                    Next steps
                    <textarea
                      value={nextSteps}
                      onChange={event => setNextSteps(event.target.value)}
                      className="min-h-20 rounded-lg border bg-white p-3 text-sm font-normal normal-case tracking-normal text-slate-700"
                    />
                  </label>
                </div>
                <Button
                  className="mt-4 bg-[#147d66] hover:bg-[#0f6956]"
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
