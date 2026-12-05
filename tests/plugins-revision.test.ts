import { beforeEach, describe, expect, it } from "vitest";
import {
  clearPluginRuntimeCache,
  listEnabledPlugins,
  type PluginRow,
} from "../src/worker/repositories/plugins";
import { clearMemoryCache } from "../src/worker/services/cache";
import type { Env } from "../src/worker/types";

interface FakeState {
  rev: string;
  rows: PluginRow[];
  listQueries: number;
}

function pluginRow(id: string): PluginRow {
  const manifest = {
    id,
    name: id,
    version: "1.0.0",
    description: "",
    author: "",
    entry: "quickjs",
    minVersion: "1.0.0",
    permissions: [],
    hooks: ["post.published"],
    filters: [],
  };
  return {
    id,
    name: id,
    version: "1.0.0",
    description: "",
    author: "",
    entry: "quickjs",
    manifest_json: JSON.stringify(manifest),
    source_code: `plugin({ id: "${id}", name: "${id}", version: "1.0.0", hooks: {} })`,
    status: "enabled",
    config_json: "{}",
    last_error: "",
    installed_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function fakeEnv(state: FakeState): Env {
  const statement = {
    bind: () => statement,
    first: async () => ({ rev: state.rev }),
    all: async () => {
      state.listQueries += 1;
      return { results: state.rows };
    },
    run: async () => ({}),
  };
  const db = {
    prepare: () => statement,
    batch: async () => [],
  };
  return { DB: db } as unknown as Env;
}

/** Simulates what a mutation + bumpContentVersion does to the caches. */
function afterMutation(): void {
  clearPluginRuntimeCache();
  clearMemoryCache();
}

describe("listEnabledPlugins revision cache", () => {
  beforeEach(() => {
    afterMutation();
  });

  it("only queries the list while the revision is unchanged", async () => {
    const state: FakeState = { rev: "2026-01-01T00:00:00.000Z", rows: [pluginRow("a")], listQueries: 0 };
    const env = fakeEnv(state);

    const first = await listEnabledPlugins(env);
    const second = await listEnabledPlugins(env);

    expect(first.map((plugin) => plugin.id)).toEqual(["a"]);
    expect(second.map((plugin) => plugin.id)).toEqual(["a"]);
    expect(state.listQueries).toBe(1);
  });

  it("reloads as soon as the revision stamp changes", async () => {
    const state: FakeState = { rev: "2026-01-01T00:00:00.000Z", rows: [pluginRow("a")], listQueries: 0 };
    const env = fakeEnv(state);
    await listEnabledPlugins(env);

    // Enabling or editing a plugin touches updated_at, then the route clears caches.
    state.rev = "2026-01-01T00:00:01.000Z";
    state.rows = [pluginRow("a"), pluginRow("b")];
    afterMutation();

    const fresh = await listEnabledPlugins(env);
    expect(fresh.map((plugin) => plugin.id)).toEqual(["a", "b"]);
    expect(state.listQueries).toBe(2);
  });

  it("reloads even when another isolate only clears the shared revision memo", async () => {
    const state: FakeState = { rev: "t1", rows: [pluginRow("a")], listQueries: 0 };
    const env = fakeEnv(state);
    await listEnabledPlugins(env);

    // Another isolate edited the plugin: our in-memory list is stale but the
    // revision memo is gone, so the next read must re-check D1.
    state.rev = "t2";
    state.rows = [pluginRow("a"), pluginRow("b")];
    clearMemoryCache();

    const fresh = await listEnabledPlugins(env);
    expect(fresh.map((plugin) => plugin.id)).toEqual(["a", "b"]);
    expect(state.listQueries).toBe(2);
  });
});
