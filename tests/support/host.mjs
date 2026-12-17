import { registerHooks } from "node:module";

export function mockHost(url, ...extra) {
  const modules = new Set(["herdr", "gpui-kit", "gpui-base", ...extra]);
  return registerHooks({
    resolve(name, context, next) {
      return modules.has(name) ? { url, shortCircuit: true } : next(name, context);
    },
  });
}

export class View {}
export const clicks = new Map(), hovers = new Map(), pointers = new Set();

export function elements(text, background) {
  function div() {
    let id;
    const el = new Proxy({}, {
      get: (_, key) => (value, apply) => {
        if (key === "id") id = value;
        if (key === "on_hover") hovers.set(id, value);
        if (key === "cursor_pointer") pointers.add(id);
        if (key === "on_click") clicks.set(id, value);
        if (key === "bg") background?.(id, value);
        if (key === "child" && typeof value === "string") text?.(value);
        if (key === "when" && value) apply(el);
        return el;
      },
    });
    return el;
  }
  return { div, h_flex: div, v_flex: div, svg: div, image: div };
}
