import { useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import { CopyLine } from "./parts";

const base = "/api/v1";
type Document = {
  paths: Record<
    string,
    Record<string, { summary: string; "x-permission": string | null }>
  >;
};

/** What the customer's own developer needs. It is read from the API, so it is always current. */
export default function DeveloperGuide() {
  const { tr } = useLanguage();
  const guide = useQuery({
    queryKey: ["api-guide"],
    queryFn: async (): Promise<Document> => {
      const response = await fetch(`${base}/openapi.json`);
      if (!response.ok) throw new Error("The list could not be loaded.");
      return response.json();
    },
  });
  const routes = Object.entries(guide.data?.paths ?? {}).flatMap(
    ([path, methods]) =>
      Object.entries(methods).map(([method, details]) => ({
        path,
        method,
        ...details,
      }))
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{tr("For your developer")}</CardTitle>
        <p className="text-sm text-muted-foreground">
          {tr(
            "Send the developer of the other system this address, a key, and the technical file. The file opens in Postman and similar tools."
          )}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <CopyLine
          label="Connection address"
          value={`${window.location.origin}${base}`}
        />
        <Button asChild variant="outline" size="sm">
          <a href={`${base}/openapi.json`} download="pharmaflow-api.json">
            {tr("Download the technical file")}
          </a>
        </Button>
        {guide.isError && (
          <p className="text-sm text-destructive">
            {tr("The list could not be loaded.")}
          </p>
        )}
        {!!routes.length && (
          <details>
            <summary className="cursor-pointer text-sm font-medium">
              {tr("Everything a system can ask for")}
            </summary>
            <div className="mt-3 overflow-x-auto" dir="ltr" data-i18n-dynamic>
              <table className="w-full min-w-[640px] text-left text-sm">
                <tbody>
                  {routes.map(route => (
                    <tr
                      key={route.method + route.path}
                      className="border-b align-top last:border-0"
                    >
                      <td className="whitespace-nowrap py-2 pe-4 font-mono text-xs leading-5">
                        {route.method.toUpperCase()} {route.path}
                      </td>
                      <td className="py-2 pe-4">{route.summary}</td>
                      <td className="py-2 font-mono text-xs leading-5 text-muted-foreground">
                        {route["x-permission"]}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        )}
      </CardContent>
    </Card>
  );
}
