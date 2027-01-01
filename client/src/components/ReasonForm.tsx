import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLanguage } from "@/contexts/LanguageContext";

/** Asks why before something recorded is taken back. */
export function ReasonForm({
  pending,
  onConfirm,
  onCancel,
}: {
  pending: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const { tr } = useLanguage();
  const [reason, setReason] = useState("");
  return (
    <form
      className="flex flex-wrap gap-2"
      onSubmit={event => {
        event.preventDefault();
        onConfirm(reason);
      }}
    >
      <Input
        required
        minLength={5}
        className="w-56"
        aria-label={tr("Reason")}
        placeholder={tr("Reason")}
        value={reason}
        onChange={event => setReason(event.target.value)}
      />
      <Button disabled={pending}>{tr("Confirm")}</Button>
      <Button type="button" variant="outline" onClick={onCancel}>
        {tr("Cancel")}
      </Button>
    </form>
  );
}
