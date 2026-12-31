import type { ColumnDef } from "@tanstack/react-table";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { COLLECT_ONLY, type SaleListLine } from "@/lib/sale-empties";
import { saleTypeLabel } from "@/lib/sale-types";

/**
 * Item, Type, Qty and Empties in as columns of their own on a sale list, where
 * each row is a whole invoice. An invoice with several items stacks them, and
 * every column draws the same lines at the same height, so a line reads
 * straight across.
 *
 * On a phone the row is a card, where four stacks would lose track of which
 * line is which; there the item cell carries the whole line instead.
 */
export function saleLineColumns<TSale>(
  linesOf: (sale: TSale) => SaleListLine[],
): ColumnDef<TSale>[] {
  return [
    {
      id: "item",
      header: "Item",
      // The names, so the list's search finds an invoice by what is on it
      accessorFn: (sale) => linesOf(sale).map((line) => line.name).join(", "),
      cell: ({ row }) => {
        const lines = linesOf(row.original);
        if (lines.length === 0) return "No items";
        return (
          <Stack
            lines={lines}
            render={(line) => (
              <div className="min-w-0">
                <p className="max-md:break-words md:max-w-42 md:truncate 2xl:max-w-60" title={line.name}>
                  {line.name}
                </p>
                <p className="text-muted-foreground text-xs md:hidden">
                  {lineSummary(line)}
                </p>
              </div>
            )}
          />
        );
      },
    },
    {
      id: "type",
      header: "Type",
      accessorFn: (sale) => linesOf(sale).map((line) => saleTypeLabel(line.type)).join(", "),
      meta: { desktopOnly: true },
      cell: ({ row }) => (
        <Stack
          lines={linesOf(row.original)}
          render={(line) => (
            <Badge variant={line.type === COLLECT_ONLY ? "secondary" : "outline"}>
              {saleTypeLabel(line.type)}
            </Badge>
          )}
        />
      ),
    },
    {
      id: "qty",
      header: "Qty",
      meta: { className: "text-right", desktopOnly: true },
      cell: ({ row }) => (
        <Stack
          right
          lines={linesOf(row.original)}
          render={(line) => line.quantity ?? "—"}
        />
      ),
    },
    {
      id: "emptiesIn",
      header: "Empties in",
      meta: { className: "text-right", desktopOnly: true },
      cell: ({ row }) => (
        <Stack
          right
          lines={linesOf(row.original)}
          render={(line) => (line.empties > 0 ? line.empties : "—")}
        />
      ),
    },
  ];
}

/** One line in words, for the phone card: "RENT · Qty 20 · Empties 30". */
function lineSummary(line: SaleListLine): string {
  return [
    saleTypeLabel(line.type),
    line.quantity !== undefined && `Qty ${line.quantity}`,
    line.empties > 0 && `Empties ${line.empties}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function Stack({
  lines,
  render,
  right = false,
}: {
  lines: SaleListLine[];
  render: (line: SaleListLine) => React.ReactNode;
  right?: boolean;
}) {
  return (
    <div className="text-sm max-md:space-y-1.5">
      {lines.map((line) => (
        <div
          key={line.key}
          className={cn(
            "flex items-center md:h-7",
            right && "justify-end tabular-nums",
          )}
        >
          {render(line)}
        </div>
      ))}
    </div>
  );
}
