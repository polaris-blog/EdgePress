export function Brand({ subtitle }: { subtitle?: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden="true"
        className="grid h-7 w-7 flex-none place-items-center rounded-md bg-kumo-brand text-[15px] font-extrabold tracking-tighter text-white"
      >
        E
      </span>
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-[13px] font-bold tracking-[0.14em] text-kumo-strong uppercase">
          EdgePress
        </span>
        {subtitle ? <span className="block truncate text-[10px] text-kumo-subtle">{subtitle}</span> : null}
      </span>
    </div>
  );
}
