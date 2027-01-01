import { useFeatures } from "@/_core/hooks/useFeatures";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { badgeTone } from "@/components/Page";
import { Name } from "@/components/OperationsParts";
import { useLanguage } from "@/contexts/LanguageContext";
import { trpc } from "@/lib/trpc";
import {
  findNoteProblems,
  noteProblems,
  type NoteFinding,
} from "@shared/noteCheck";

/** What the AI provider may be used for now, in this company. */
export function useAiReady() {
  const has = useFeatures();
  const status = trpc.ai.status.useQuery(undefined, { enabled: has("ai") });
  return status.data ?? { brief: false, noteCheck: false };
}

/** Points at words to look at. It never stops a note from being saved. */
export function RemarkList({
  remarks,
}: {
  remarks: Array<NoteFinding & { why?: string }>;
}) {
  const { tr } = useLanguage();
  return (
    <ul className="grid gap-3">
      {remarks.map(({ code, written, why }, index) => (
        <li key={index} className="text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{tr(noteProblems[code].title)}</span>
            <Badge className={badgeTone(noteProblems[code].level)}>
              {tr(noteProblems[code].level === "high" ? "Important" : "Check")}
            </Badge>
          </div>
          {written && (
            <p className="mt-1 text-secondary-foreground" dir="auto">
              <Name>“{written}”</Name>
            </p>
          )}
          <p
            className="mt-1 text-muted-foreground"
            dir={why ? "auto" : undefined}
          >
            {why ? <Name>{why}</Name> : tr(noteProblems[code].advice)}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** Asks the AI provider to read the meaning too. Hidden where the company has not turned it on. */
export function AiNoteCheck({
  request,
}: {
  request: { visitId: string } | { note: string; accountId?: string };
}) {
  const { tr } = useLanguage();
  const ready = useAiReady().noteCheck;
  const ask = trpc.ai.noteCheck.ask.useMutation();
  if (!ready) return null;
  // An answer about an older wording would mislead.
  const current = JSON.stringify(ask.variables) === JSON.stringify(request);
  const short = "note" in request && request.note.trim().length < 10;
  return (
    <div className="grid justify-items-start gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={short || ask.isPending}
        onClick={() => ask.mutate(request)}
      >
        {tr(ask.isPending ? "Checking…" : "Check with AI")}
      </Button>
      {current && ask.error && (
        <p role="alert" className="text-sm text-destructive">
          {tr(ask.error.message)}
        </p>
      )}
      {current &&
        ask.data &&
        (ask.data.length ? (
          <RemarkList remarks={ask.data} />
        ) : (
          <p className="text-sm text-muted-foreground">
            {tr(
              "The AI check found nothing. You are still responsible for the note."
            )}
          </p>
        ))}
    </div>
  );
}

/** The check under a visit form, while the note is being written. */
export default function NoteRemarks({
  note,
  accountId,
}: {
  note: string;
  accountId?: string;
}) {
  const has = useFeatures();
  const { tr } = useLanguage();
  if (!has("noteCheck")) return null;
  const remarks = findNoteProblems(note);
  return (
    <div className="grid gap-3" aria-live="polite">
      {remarks.length > 0 && (
        <div
          data-testid="note-remarks"
          className="grid gap-3 rounded-lg border p-4"
        >
          <p className="text-sm text-muted-foreground">
            {tr(
              "Look at these words before saving. You can still save the visit."
            )}
          </p>
          <RemarkList remarks={remarks} />
        </div>
      )}
      <AiNoteCheck request={{ note, accountId }} />
    </div>
  );
}
