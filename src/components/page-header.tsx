export function PageHeader({
  title,
  description,
  actions,
  as: Heading = "h1",
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  as?: "h1" | "h2";
}) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div className="space-y-1">
        <Heading
          className={
            Heading === "h1"
              ? "text-2xl font-semibold tracking-tight"
              : "text-lg font-semibold tracking-tight"
          }
        >
          {title}
        </Heading>
        {description && (
          <p className="text-sm text-muted-foreground">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
