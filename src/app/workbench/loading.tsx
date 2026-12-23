export default function WorkbenchLoading() {
  return (
    <div className="flex flex-col gap-3">
      <div className="h-6 w-44 animate-pulse rounded bg-line/60" />
      <div className="h-[420px] animate-pulse rounded-lg border border-line bg-surface/60" />
    </div>
  );
}
