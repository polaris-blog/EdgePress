import type { ConfigSetting, ConfigValues } from "../../shared/config";

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  entry: "quickjs";
  minVersion: string;
  permissions: string[];
  hooks: string[];
  filters?: string[];
  /**
   * Optional settings schema. When present, the admin renders the same form
   * controls as theme settings instead of a raw JSON editor.
   */
  settings?: Record<string, ConfigSetting>;
  defaults?: ConfigValues;
}
