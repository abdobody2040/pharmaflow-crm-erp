import { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The name of the screen, what it is for, and its main actions. */
export function PageHeader({
  title,
  description,
  actions,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="text-2xl font-medium leading-9">{title}</h1>
        {description && (
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      {actions && (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </header>
  );
}

/** One figure and what it counts. */
export function Stat({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-2 text-3xl font-medium leading-none tabular-nums">
        {value}
      </p>
    </div>
  );
}

const MAX_DOSES = 14;

/**
 * Progress drawn like a blister pack: one capsule for each planned item, filled
 * once it is done. Long plans share a fixed number of capsules.
 */
export function DoseStrip({
  done,
  total,
  className,
}: {
  done: number;
  total: number;
  className?: string;
}) {
  const doses = Math.min(Math.max(total, 1), MAX_DOSES);
  const share = total > 0 ? Math.min(done / total, 1) : 0;
  // Only a finished plan shows a full strip, and a started one is never empty.
  const filled =
    share === 1 ? doses : Math.min(Math.ceil(share * doses), doses - 1);
  return (
    <div aria-hidden className={cn("flex gap-1", className)}>
      {Array.from({ length: doses }, (_, index) => (
        <span
          key={index}
          className={cn(
            "h-2 max-w-8 flex-1 rounded-full",
            index < filled ? "bg-primary" : "bg-input"
          )}
        />
      ))}
    </div>
  );
}

const tones = {
  good: "bg-success-soft text-success",
  wait: "bg-warning-soft text-warning",
  bad: "bg-danger-soft text-destructive",
  quiet: "bg-muted text-secondary-foreground",
};

const toneOf: Record<string, keyof typeof tones> = {
  active: "good",
  approved: "good",
  accepted: "good",
  completed: "good",
  delivered: "good",
  reimbursed: "good",
  published: "good",
  submitted: "wait",
  pending: "wait",
  queued: "wait",
  paused: "wait",
  invited: "wait",
  medium: "wait",
  high: "bad",
  critical: "bad",
  rejected: "bad",
  failed: "bad",
  blocked: "bad",
  suspended: "bad",
  revoked: "bad",
  past_due: "bad",
};

/** Colour classes for a status badge. Unknown and neutral states stay grey. */
export const badgeTone = (status: string) =>
  `border-0 ${tones[toneOf[status] ?? "quiet"]}`;
