import { useRef, useState } from "react";
import { Badge, Button, Input } from "@cloudflare/kumo";
import { Images, Plus, Trash } from "@phosphor-icons/react";
import { api, ApiError } from "../lib/api";
import { useToast } from "./useToast";

/** Mirrors shared/config.ts: image lists are capped for page weight. */
export const MAX_IMAGE_LIST = 5;

export async function uploadImage(file: File): Promise<string> {
  const form = new FormData();
  form.set("file", file);
  form.set("alt", file.name);
  const result = await api<{ url: string }>("/admin/media/upload", { method: "POST", form });
  return result.url;
}

/** Upload button shared by every image control; failures surface as toasts. */
export function UploadButton({ label, onUploaded }: { label: string; onUploaded: (url: string) => void }) {
  const toast = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Button size="sm" variant="secondary" loading={busy} onClick={() => inputRef.current?.click()}>
        {label}
      </Button>
      <input
        ref={inputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
        className="hidden"
        onChange={async (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (!file) return;
          setBusy(true);
          try {
            onUploaded(await uploadImage(file));
          } catch (cause) {
            toast(cause instanceof ApiError ? cause.message : "上传失败", "error");
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}

/** Single image URL with preview (site icon). */
export function SingleImageField({
  label,
  description,
  value,
  onValue,
}: {
  label: string;
  description?: string;
  value: string;
  onValue: (value: string) => void;
}) {
  return (
    <div className="rounded-lg border border-kumo-line px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-kumo-default">{label}</p>
          {description && <p className="mt-0.5 text-[11px] leading-relaxed text-kumo-subtle">{description}</p>}
        </div>
        <UploadButton label="上传图片" onUploaded={onValue} />
      </div>
      <div className="mt-3 flex items-center gap-3">
        <span className="grid h-12 w-12 flex-none place-items-center overflow-hidden rounded-lg border border-kumo-line bg-kumo-tint">
          {value ? (
            <img src={value} alt="" className="h-full w-full object-contain" />
          ) : (
            <Images size={18} className="text-kumo-subtle" />
          )}
        </span>
        <Input
          aria-label={label}
          value={value}
          placeholder="/media/… 或 https://…"
          onChange={(event) => onValue(event.target.value)}
          className="min-w-0 flex-1"
        />
      </div>
    </div>
  );
}

/** Ordered image list (home banner). Empty list means "use the default hero". */
export function ImageListField({
  label,
  description,
  value,
  onValue,
}: {
  label: string;
  description?: string;
  value: string[];
  onValue: (value: string[]) => void;
}) {
  const update = (next: string[]) => onValue(next.slice(0, MAX_IMAGE_LIST));
  return (
    <div className="rounded-lg border border-kumo-line px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium text-kumo-default">{label}</p>
          {description && <p className="mt-0.5 text-[11px] leading-relaxed text-kumo-subtle">{description}</p>}
        </div>
        <Badge variant="neutral">
          {value.filter(Boolean).length} / {MAX_IMAGE_LIST}
        </Badge>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {value.map((url, index) => (
          <div key={index} className="flex flex-wrap items-center gap-2">
            <span className="grid h-10 w-16 flex-none place-items-center overflow-hidden rounded border border-kumo-line bg-kumo-tint">
              {url ? (
                <img src={url} alt="" className="h-full w-full object-cover" />
              ) : (
                <Images size={16} className="text-kumo-subtle" />
              )}
            </span>
            <Input
              aria-label={`第 ${index + 1} 张图片`}
              value={url}
              placeholder="/media/… 或 https://…"
              onChange={(event) =>
                update(value.map((item, itemIndex) => (itemIndex === index ? event.target.value : item)))
              }
              className="min-w-0 flex-1"
            />
            <UploadButton
              label="替换"
              onUploaded={(next) => update(value.map((item, itemIndex) => (itemIndex === index ? next : item)))}
            />
            <Button
              size="sm"
              variant="ghost"
              icon={<Trash size={14} />}
              aria-label={`移除第 ${index + 1} 张图片`}
              onClick={() => update(value.filter((_, itemIndex) => itemIndex !== index))}
            />
          </div>
        ))}
        {value.length < MAX_IMAGE_LIST && (
          <div>
            <Button size="sm" variant="secondary" icon={<Plus size={14} />} onClick={() => update([...value, ""])}>
              添加图片
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}
