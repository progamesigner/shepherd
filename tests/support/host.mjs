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
export const clicks = new Map(), hovers = new Map(), pointers = new Set(), nodes = new Map();

export function elements(text, background) {
  const byEl = new WeakMap();
  function make(kind) {
    return (arg) => {
      const node = { kind, arg, id: null, children: [], calls: [] };
      const el = new Proxy({}, {
        get: (_, key) => (value, apply) => {
          node.calls.push(key);
          if (key === "id") { node.id = value; nodes.set(value, node); }
          if (key === "on_mouse_down" && value === "left") node.down = apply;
          if (key === "on_mouse_up" && value === "left") node.up = apply;
          if (key === "on_hover") hovers.set(node.id, value);
          if (key === "cursor_pointer") pointers.add(node.id);
          if (key === "on_click") clicks.set(node.id, value);
          if (key === "bg") background?.(node.id, value);
          if (key === "child") {
            if (typeof value === "string") text?.(value);
            node.children.push(byEl.get(value) ?? value);
          }
          if (key === "children" && Array.isArray(value)) {
            for (const c of value) node.children.push(byEl.get(c) ?? c);
          }
          if (key === "when" && value) apply(el);
          return el;
        },
      });
      byEl.set(el, node);
      return el;
    };
  }
  return { div: make("div"), h_flex: make("h_flex"), v_flex: make("v_flex"), svg: make("svg"), image: make("image") };
}
