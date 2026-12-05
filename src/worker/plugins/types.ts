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
}
