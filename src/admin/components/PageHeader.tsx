import type { ReactNode } from "react";
import { Breadcrumbs } from "@cloudflare/kumo";

export interface Crumb {
  label: string;
  href?: string;
}

export function PageHeader({
  title,
  description,
  crumbs,
  actions,
}: {
  title: string;
  description?: ReactNode;
  crumbs?: Crumb[];
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 border-b border-kumo-line pb-5">
      <Breadcrumbs size="sm">
        <Breadcrumbs.Link href="/admin">控制台</Breadcrumbs.Link>
        {crumbs?.map((crumb, index) => (
          <span key={`${crumb.label}-${index}`} className="flex items-center gap-1.5">
            <Breadcrumbs.Separator />
            {crumb.href ? (
              <Breadcrumbs.Link href={crumb.href}>{crumb.label}</Breadcrumbs.Link>
            ) : (
              <Breadcrumbs.Current>{crumb.label}</Breadcrumbs.Current>
            )}
          </span>
        ))}
      </Breadcrumbs>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-[26px] leading-tight font-semibold tracking-tight text-kumo-strong">{title}</h1>
          {description ? <p className="mt-1.5 text-sm text-kumo-subtle">{description}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}
