import { useState } from "react";
import { toast } from "sonner";
import { badgeTone } from "@/components/Page";
import VisitForm, { priorities } from "@/components/VisitForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";
import { formatDateTime } from "@/lib/locale";
import { trpc, type RouterOutputs } from "@/lib/trpc";

type Proposal = RouterOutputs["crm"]["plans"]["proposals"]["list"][number];
const statuses = {
  draft: "Not sent yet",
  submitted: "Waiting for approval",
  returned: "Changes requested",
  approved: "Approved",
} as const;
const tones = {
  draft: "draft",
  submitted: "submitted",
  returned: "rejected",
  approved: "approved",
} as const;

function ProposedVisits({
  proposal,
  onDrop,
}: {
  proposal: Proposal;
  onDrop?: (id: string) => void;
}) {
  const { tr } = useLanguage();
  return (
    <ul className="divide-y">
      {proposal.visits.map(visit => (
        <li
          key={visit.id}
          className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm"
        >
          <div data-i18n-dynamic="true">
            <p className="font-medium">{visit.accountName}</p>
            <p className="text-xs text-muted-foreground">
              {formatDateTime(visit.plannedStartAt)} ·{" "}
              {tr(priorities[visit.priority])}
              {visit.objective ? ` · ${visit.objective}` : ""}
            </p>
          </div>
          {onDrop && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onDrop(visit.id)}
            >
              {tr("Remove")}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

function useProposalMutations() {
  const { tr } = useLanguage();
  const utils = trpc.useUtils();
  return {
    tr,
    options: {
      onSuccess: () => utils.crm.plans.invalidate(),
      onError: (error: { message: string }) => {
        toast.error(tr(error.message));
      },
    },
  };
}

/** The representative's side: suggest visits for a cycle, then send them to the manager. */
export function ProposeVisits({ cyclePlanId }: { cyclePlanId: string }) {
  const { tr, options } = useProposalMutations();
  const proposals = trpc.crm.plans.proposals.list.useQuery();
  const add = trpc.crm.plans.proposals.addVisit.useMutation(options);
  const drop = trpc.crm.plans.proposals.dropVisit.useMutation(options);
  const send = trpc.crm.plans.proposals.submit.useMutation(options);
  const mine =
    proposals.data?.filter(item => item.cyclePlanId === cyclePlanId) ?? [];
  const waiting = mine.some(item => item.status === "submitted");
  return (
    <div className="mt-4 space-y-4 border-t pt-4">
      {!waiting && (
        <VisitForm
          busy={add.isPending}
          onAdd={visit =>
            add.mutateAsync({ cyclePlanId, ...visit }).then(
              () => true,
              () => false
            )
          }
        />
      )}
      {proposals.data && !mine.length && (
        <p className="text-sm text-muted-foreground">
          {tr(
            "Add the visits you suggest, then send them to your manager for approval."
          )}
        </p>
      )}
      {mine.map(proposal => {
        const open =
          proposal.status === "draft" || proposal.status === "returned";
        return (
          <section key={proposal.id} className="rounded-lg border p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Badge className={badgeTone(tones[proposal.status])}>
                {tr(statuses[proposal.status])}
              </Badge>
              {open && (
                <Button
                  disabled={send.isPending || !proposal.visits.length}
                  onClick={() => send.mutate({ id: proposal.id })}
                >
                  {tr("Send for approval")}
                </Button>
              )}
            </div>
            {proposal.decisionNote && (
              <p className="mt-3 text-sm" data-i18n-dynamic="true">
                {tr("Manager's note")}: {proposal.decisionNote}
              </p>
            )}
            <ProposedVisits
              proposal={proposal}
              onDrop={
                open
                  ? id => drop.mutate({ proposalId: proposal.id, id })
                  : undefined
              }
            />
          </section>
        );
      })}
    </div>
  );
}

/** The manager's side: plans that wait for a decision. Shown only when there are any. */
export function ProposalsToApprove() {
  const { tr } = useLanguage();
  const proposals = trpc.crm.plans.proposals.list.useQuery();
  if (!proposals.data?.length) return null;
  return (
    <Card>
      <CardContent className="space-y-4 p-5">
        <h2 className="text-base font-medium">
          {tr("Visit plans waiting for your approval")}
        </h2>
        {proposals.data.map(proposal => (
          <ProposalToApprove key={proposal.id} proposal={proposal} />
        ))}
      </CardContent>
    </Card>
  );
}

function ProposalToApprove({ proposal }: { proposal: Proposal }) {
  const { tr, options } = useProposalMutations();
  const [note, setNote] = useState("");
  const decide = trpc.crm.plans.proposals.decide.useMutation(options);
  const answer = (approve: boolean) =>
    decide.mutate({ id: proposal.id, approve, note: note.trim() || undefined });
  return (
    <section
      aria-label={proposal.repName ?? proposal.repEmail}
      className="rounded-lg border p-4"
    >
      <p className="font-medium" data-i18n-dynamic="true">
        {proposal.repName ?? proposal.repEmail} · {proposal.cycleName}
      </p>
      <ProposedVisits proposal={proposal} />
      <div className="mt-3 flex flex-wrap gap-2">
        <Input
          className="min-w-52 flex-1"
          aria-label={tr("Note to the representative")}
          placeholder={tr("Note to the representative")}
          maxLength={1000}
          value={note}
          onChange={event => setNote(event.target.value)}
        />
        <Button disabled={decide.isPending} onClick={() => answer(true)}>
          {tr("Approve plan")}
        </Button>
        <Button
          variant="outline"
          disabled={decide.isPending || !note.trim()}
          title={tr("Write what should change")}
          onClick={() => answer(false)}
        >
          {tr("Return for changes")}
        </Button>
      </div>
    </section>
  );
}
