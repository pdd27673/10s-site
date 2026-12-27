import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isValidElement } from "react";

// There is no DOM here, so the hooks are replaced by ones that keep state between
// calls, and `render` below walks the element tree the page returns.
const hooks = vi.hoisted(() => ({
  slots: [] as unknown[],
  next: 0,
  effects: [] as (() => unknown)[],
}));

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => {
    const { slots } = hooks;
    const i = hooks.next++;
    if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
    const set = (value: unknown) => {
      slots[i] = typeof value === "function" ? value(slots[i]) : value;
    };
    return [slots[i], set];
  },
  useEffect: (effect: () => unknown) => void hooks.effects.push(effect),
  useCallback: (fn: unknown) => fn,
  useRef: (current: unknown) => ({ current }),
}));
vi.mock("next-auth/react", () => ({
  useSession: () => ({ status: "authenticated", data: { user: { email: "admin@example.com" } } }),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: () => {} }),
  useSearchParams: () => new URLSearchParams("tab=admin&adminTab=system"),
}));
vi.mock("next/link", () => ({ default: () => null }));
vi.mock("@/components/layout/SiteNav", () => ({ SiteNav: () => null }));

import Dashboard from "./page";

const stateOf = new Map<unknown, unknown[]>();

/** Renders the page with its current state: all its text, and its buttons by label. */
function render() {
  const text: string[] = [];
  const buttons = new Map<unknown, () => unknown>();
  const walk = (node: unknown): void => {
    if (typeof node === "string") text.push(node);
    if (Array.isArray(node)) node.forEach(walk);
    if (!isValidElement<{ children?: unknown; onClick?: () => unknown }>(node)) return;
    if (typeof node.type === "function") {
      if (!stateOf.has(node.type)) stateOf.set(node.type, []);
      hooks.slots = stateOf.get(node.type)!;
      hooks.next = 0;
      walk((node.type as (props: unknown) => unknown)(node.props));
      return;
    }
    if (node.type === "button" && node.props.onClick) buttons.set(node.props.children, node.props.onClick);
    walk(node.props.children);
  };
  walk(<Dashboard />);
  return { text, buttons };
}

let scrapeOk: boolean;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setTimeout"] }); // the banner clears itself after 5s
  scrapeOk = true;
  vi.stubGlobal("fetch", async (url: string) => ({
    ok: url === "/api/admin/scrape" ? scrapeOk : true,
    json: async () => ({ user: { isAdmin: 1 } }),
  }));
  stateOf.clear();
  hooks.effects = [];

  // Mount, and let the page find out that the user is an admin.
  render();
  hooks.effects.forEach((effect) => effect());
  await new Promise((resolve) => setImmediate(resolve));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("dashboard admin tab messages", () => {
  it("shows the confirmation of an admin action", async () => {
    await render().buttons.get("Run Scrape Now")?.();
    expect(render().text).toContain("Scrape job started successfully");
  });

  it("shows the error of a failed admin action", async () => {
    scrapeOk = false;
    await render().buttons.get("Run Scrape Now")?.();
    expect(render().text).toContain("Failed to start scrape");
  });
});
