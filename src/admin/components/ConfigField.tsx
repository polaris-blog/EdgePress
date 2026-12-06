import { Input, Select, SensitiveInput, Switch } from "@cloudflare/kumo";
import type { ConfigValue, ThemeSetting } from "../lib/types";
import { ImageListField } from "./ImageField";

/**
 * One control per declared setting. Shared by the theme config dialog and the
 * plugin config dialog so both render identical controls for the same schema.
 *
 * `secret` renders Kumo's SensitiveInput (masked, reveal + copy buttons, same
 * h-9 field height). A plain `type="password"` Input looked empty and invited
 * the browser's password manager to offer autofill on a non-credential field.
 */
export function ConfigField({
  settingKey,
  setting,
  value,
  onChange,
  secret = false,
}: {
  settingKey: string;
  setting: ThemeSetting;
  value: ConfigValue;
  onChange: (value: ConfigValue) => void;
  secret?: boolean;
}) {
  const label = setting.label ?? settingKey;
  if (setting.type === "images") {
    const list = Array.isArray(value) ? value.map((item) => String(item ?? "")) : [];
    return (
      <ImageListField
        label={label}
        description={setting.description}
        value={list}
        onValue={(next) => onChange(next)}
      />
    );
  }
  if (setting.type === "boolean") {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-kumo-line px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-sm text-kumo-default">{label}</p>
          {setting.description && <p className="text-[11px] text-kumo-subtle">{setting.description}</p>}
        </div>
        <Switch checked={value === true} onClick={() => onChange(!(value === true))} aria-label={label} />
      </div>
    );
  }
  if (setting.type === "color") {
    return (
      <div className="flex items-end gap-3">
        <div>
          <p className="mb-1 text-xs text-kumo-default">{label}</p>
          <input
            type="color"
            value={String(value || "#f6821f")}
            onChange={(event) => onChange(event.target.value)}
            className="h-9 w-14 cursor-pointer rounded border border-kumo-line bg-kumo-control p-1"
            aria-label={`${label} 颜色选择器`}
          />
        </div>
        <Input
          label="Hex"
          value={String(value)}
          onChange={(event) => onChange(event.target.value)}
          className="w-32 font-mono"
        />
        {setting.description && <p className="text-[11px] text-kumo-subtle">{setting.description}</p>}
      </div>
    );
  }
  if (setting.type === "select") {
    const map: Record<string, string> = {};
    for (const option of setting.options ?? []) map[option.value] = option.label;
    return (
      <Select
        label={label}
        description={setting.description}
        value={String(value)}
        items={map}
        onValueChange={(next) => onChange(String(next))}
      />
    );
  }
  if (setting.type === "number") {
    return (
      <Input
        label={label}
        description={setting.description}
        type="number"
        value={String(value)}
        onChange={(event) => onChange(Number(event.target.value))}
      />
    );
  }
  if (secret) {
    return (
      <SensitiveInput
        label={label}
        description={setting.description}
        placeholder="未设置，留空即可"
        autoComplete="off"
        value={String(value)}
        onValueChange={(next) => onChange(next)}
      />
    );
  }
  return (
    <Input
      label={label}
      description={setting.description}
      value={String(value)}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
