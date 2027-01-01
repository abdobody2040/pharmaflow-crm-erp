import { toast } from "sonner";
import { useLanguage } from "@/contexts/LanguageContext";

/** Shows what came of a change, and reads the figures again either way. */
export function useResult(refresh: () => Promise<unknown>) {
  const { tr } = useLanguage();
  return (message: string, onDone?: () => void) => ({
    onSuccess: async () => {
      toast.success(tr(message));
      await refresh();
      onDone?.();
    },
    onError: async (error: { message: string }) => {
      // Field checks arrive as a list; the first one is enough to act on.
      let text = error.message;
      try {
        text = JSON.parse(text)[0].message;
      } catch {
        // An ordinary message.
      }
      toast.error(tr(text));
      await refresh();
    },
  });
}
