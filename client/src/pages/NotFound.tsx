import { useLanguage } from "@/contexts/LanguageContext";
import { Button } from "@/components/ui/button";
import { useLocation } from "wouter";

export default function NotFound() {
  const { tr } = useLanguage();
  const [, setLocation] = useLocation();

  const handleGoHome = () => {
    setLocation("/");
  };

  return (
    <main className="grid min-h-screen place-items-center p-6">
      <div className="max-w-sm">
        <p className="text-sm text-muted-foreground">404</p>
        <h1 className="mt-1 text-2xl font-medium">{tr("Page not found")}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {tr("The link may be old, or the page may have moved.")}
        </p>
        <Button onClick={handleGoHome} className="mt-6">
          {tr("Back to the main screen")}
        </Button>
      </div>
    </main>
  );
}
