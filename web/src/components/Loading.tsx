export function Loading({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="py-12 text-center text-ice-500 text-sm">{label}</div>
  );
}

export function ErrorBlock({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return (
    <div className="p-6 bg-puck/5 border border-puck/20 rounded-lg text-puck">
      <div className="font-semibold">Something went wrong.</div>
      <div className="text-sm mt-1">{msg}</div>
    </div>
  );
}
