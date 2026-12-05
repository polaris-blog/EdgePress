import { Badge } from "@cloudflare/kumo";
import { STATUS_LABELS } from "../lib/format";

const VARIANTS: Record<string, "success" | "warning" | "error" | "neutral" | "info" | "orange"> = {
  published: "success",
  draft: "neutral",
  scheduled: "warning",
  trash: "error",
  pending: "warning",
  approved: "success",
  spam: "error",
  active: "success",
  suspended: "error",
  enabled: "success",
  disabled: "neutral",
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return (
    <Badge variant={VARIANTS[status] ?? "neutral"} appearance="dot">
      {label ?? STATUS_LABELS[status] ?? status}
    </Badge>
  );
}
