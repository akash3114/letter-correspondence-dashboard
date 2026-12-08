export function StatusBadge({
  category,
  name,
}: {
  category: string;
  name: string;
}) {
  return (
    <span
      className={
        category === "OPEN"
          ? "inline-flex rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-amber-200"
          : "inline-flex rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700 ring-1 ring-slate-200"
      }
    >
      {name}
    </span>
  );
}
