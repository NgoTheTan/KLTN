export function ProjectCardsSkeleton() {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3" aria-busy="true">
      {[0, 1, 2].map((i) => (
        <div
          key={i}
          className="animate-pulse motion-reduce:animate-none rounded-2xl border border-border-subtle bg-surface p-5 space-y-4"
        >
          <div className="h-5 w-2/3 rounded bg-slate-200" />
          <div className="flex gap-2">
            <div className="h-5 w-12 rounded bg-surface-subtle" />
            <div className="h-5 w-14 rounded bg-surface-subtle" />
          </div>
          <div className="space-y-2 pt-2">
            <div className="h-3 w-full rounded bg-surface-subtle" />
            <div className="h-2 w-full rounded-full bg-surface-subtle" />
          </div>
          <div className="flex justify-between border-t border-border-subtle pt-3">
            <div className="h-3 w-20 rounded bg-surface-subtle" />
            <div className="h-3 w-16 rounded bg-slate-200" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function WorkspaceSkeleton() {
  return (
    <div className="space-y-5 animate-pulse motion-reduce:animate-none" aria-busy="true">
      <div className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-2">
        <div className="h-6 w-1/3 rounded bg-slate-200" />
        <div className="h-4 w-1/2 rounded bg-surface-subtle" />
      </div>
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-4 lg:col-span-7">
          <div className="h-5 w-40 rounded bg-slate-200" />
          <div className="h-36 w-full rounded-xl bg-surface-subtle" />
          <div className="h-12 w-full rounded-xl bg-surface-subtle" />
        </div>
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-3">
            <div className="h-5 w-44 rounded bg-slate-200" />
            <div className="h-20 w-full rounded-xl bg-surface-subtle" />
          </div>
          <div className="rounded-2xl border border-border-subtle bg-surface p-5 space-y-3">
            <div className="h-5 w-36 rounded bg-slate-200" />
            <div className="h-14 w-full rounded-xl bg-surface-subtle" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function RequirementsSkeleton() {
  return (
    <div className="grid gap-5 lg:grid-cols-12 animate-pulse motion-reduce:animate-none" aria-busy="true">
      <div className="space-y-2.5 lg:col-span-5">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="rounded-xl border border-border-subtle bg-surface p-4 space-y-2"
          >
            <div className="flex justify-between">
              <div className="h-4 w-24 rounded bg-slate-200" />
              <div className="h-4 w-12 rounded bg-surface-subtle" />
            </div>
            <div className="h-3.5 w-full rounded bg-surface-subtle" />
            <div className="h-3.5 w-4/5 rounded bg-surface-subtle" />
          </div>
        ))}
      </div>
      <div className="rounded-2xl border border-border-subtle bg-surface p-6 space-y-4 lg:col-span-7">
        <div className="h-6 w-32 rounded bg-slate-200" />
        <div className="h-28 w-full rounded-xl bg-surface-subtle" />
        <div className="h-20 w-full rounded-xl bg-surface-subtle" />
        <div className="grid grid-cols-2 gap-3">
          <div className="h-9 rounded-lg bg-surface-subtle" />
          <div className="h-9 rounded-lg bg-surface-subtle" />
        </div>
      </div>
    </div>
  );
}

export function DiagramCanvasSkeleton() {
  return (
    <div
      className="flex h-full min-h-[300px] items-center justify-center p-6 animate-pulse motion-reduce:animate-none"
      aria-busy="true"
    >
      <div className="w-full max-w-lg rounded-2xl border border-border-subtle bg-surface p-6 space-y-4">
        <div className="h-4 w-40 rounded bg-slate-200" />
        <div className="grid grid-cols-3 gap-3">
          <div className="h-16 rounded-xl bg-surface-subtle" />
          <div className="h-16 rounded-xl bg-surface-subtle" />
          <div className="h-16 rounded-xl bg-surface-subtle" />
        </div>
        <div className="h-20 rounded-xl bg-surface-subtle" />
      </div>
    </div>
  );
}
