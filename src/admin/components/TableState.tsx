import type { ReactNode } from "react";
import { Banner, Empty, SkeletonLine, Button } from "@cloudflare/kumo";
import { Tray, WarningCircle, ArrowClockwise } from "@phosphor-icons/react";

export function LoadingRows({ rows = 5 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-2 p-4">
      {Array.from({ length: rows }).map((_, index) => (
        <SkeletonLine key={index} className="h-10 w-full" />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
  icon,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <Empty
      icon={icon ?? <Tray size={40} />}
      title={title}
      description={description}
      contents={action ? <div className="flex gap-2">{action}</div> : undefined}
    />
  );
}

export function ErrorState({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Banner
      variant="error"
      icon={<WarningCircle size={20} />}
      title="加载失败"
      description={message}
      action={
        onRetry ? (
          <Button size="sm" icon={<ArrowClockwise size={14} />} onClick={onRetry}>
            重试
          </Button>
        ) : undefined
      }
    />
  );
}
