/** A table cell's value with a quieter second line under it. */
export function TwoLines({
  main,
  sub,
}: {
  main: React.ReactNode;
  sub?: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <p>{main}</p>
      {sub && (
        <p className="text-muted-foreground text-xs font-normal">{sub}</p>
      )}
    </div>
  );
}
