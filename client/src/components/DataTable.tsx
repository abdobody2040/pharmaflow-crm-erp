import { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { useLanguage } from "@/contexts/LanguageContext";
import { cn } from "@/lib/utils";

export function DataTable({
  headers,
  empty,
  footer,
  children,
}: {
  headers: string[];
  empty?: string | false;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { tr } = useLanguage();
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-start text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>
              {headers.map((header, index) => (
                <th key={index} className="px-4 py-3 text-start">
                  {tr(header)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y">{children}</tbody>
          {footer && (
            <tfoot className="border-t bg-muted font-medium">{footer}</tfoot>
          )}
        </table>
        {empty && (
          <p className="p-8 text-center text-sm text-muted-foreground">
            {tr(empty)}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export const Cell = ({
  className,
  ...props
}: React.ComponentProps<"td">) => (
  <td className={cn("px-4 py-3", className)} {...props} />
);
