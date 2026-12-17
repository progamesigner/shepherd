// Shepherd Workspace mod: dispatches layout chrome blocks and overlays by `props.view`.
// Consolidates brand, agents, quota, tabs, pane, and menu into one cohesive mod.

import { View, div } from "gpui-kit";
import { props } from "herdr";
import Brand from "./views/brand.js";
import Agents from "./views/agents.js";
import Quota from "./views/quota.js";
import Tabs from "./views/tabs.js";
import Pane from "./views/pane.js";
import Menu from "./views/menu.js";

const VIEWS = { brand: Brand, agents: Agents, quota: Quota, tabs: Tabs, pane: Pane, menu: Menu };

function resolveView(p) {
  if (p?.view && Object.hasOwn(VIEWS, p.view)) return VIEWS[p.view];
  if (p?.sortMenu || p?.snoozeMenu) return Agents;
  if (p?.all || p?.machineMenu) return Quota;
  if (p?.ids) return Tabs;
  if (p?.tab && p?.target !== undefined) return Menu;
  if (p?.pane !== undefined) return Pane;
  return Agents;
}

export default class ShepherdWorkspace extends View {
  init(initProps, cx) {
    const p = props() ?? initProps;
    const Impl = resolveView(p);
    this.impl = Object.create(Impl.prototype);
    this.impl.init?.(initProps, cx);
  }

  render(cx) {
    return this.impl ? this.impl.render(cx) : div();
  }
}
