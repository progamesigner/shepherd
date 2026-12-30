// Reconciles terminal label requests (shepherd.tab-name, shepherd.space-name) with Herdr spaces and tabs.

import { LABELS, oneLine } from "../../../core/protocol.js";
import { hc, notify, panes, run, spaces, terminals, window } from "herdr";

const TAB_NAME_LABELS = [LABELS.tabName, LABELS.legacyTabName];

export class LabelReconciler {
  constructor({ random = Math.random } = {}) {
    this.random = random;
    this.tabNameObserved = new Map();
    this.tabNamePending = new Map();
    this.tabNameTimers = new Map();
    this.tabNameBusy = new Set();
    this.tabNameNotified = new Map();
    this.spaceNamePending = new Map();
    this.spaceNameTimers = new Map();
    this.spaceNameBusy = new Set();
    this.spaceNameNotified = new Set();
    this.defaultTabs = new Map();
  }

  reconcile(cx, allTerminals, allPanes, allSpaces) {
    for (const tabID of this.tabNameObserved.keys()) {
      if (!this.tabNameTimers.has(tabID)) this.tabNameObserved.delete(tabID);
    }
    this.observe(cx, allTerminals, allPanes, allSpaces);
  }

  observe(cx, allTerminals, allPanes, allSpaces) {
    this.observeTabNameRequests(cx, this.collectTabNameRequests(allTerminals, allPanes, allSpaces));
    this.processSpaceNameRequests(cx, allTerminals, allSpaces, allPanes);
  }

  jitter(span) {
    return span > 0 ? Math.floor(this.random() * span) : 0;
  }

  // Only the screen actively viewing the target tab mutates layout immediately; others defer.
  tabActionDelay(tabID, group, kind) {
    if (kind === "clear") return this.tabNamePending.has(tabID) ? 0 : 3000 + this.jitter(1500);
    const active = Boolean(window()?.active);
    if (active && group.space?.active && group.tab?.active) return 0;
    if (active && group.space?.active) return 1500 + this.jitter(1000);
    if (active) return 3500 + this.jitter(1500);
    return 6000 + this.jitter(2500);
  }

  spaceActionDelay(key, group, allSpaces, kind) {
    const active = Boolean(window()?.active);
    const activeSpace = allSpaces.find(s => s.active);
    const sameMachine = activeSpace ? (activeSpace.machine ?? null) === group.machine : !group.machine;
    if (kind === "join") return this.spaceNamePending.has(key) || (active && sameMachine) ? 0 : 3000 + this.jitter(1500);
    if (active && sameMachine) return 0;
    if (active) return 2500 + this.jitter(1500);
    return 5500 + this.jitter(2500);
  }

  scheduleTimer(cx, timers, key, signature, kind, delay, action) {
    if (delay <= 0) {
      timers.delete(key);
      action(cx, false);
      return;
    }
    const due = Date.now() + delay;
    const existing = timers.get(key);
    if (existing && existing.kind === kind && existing.signature === signature && existing.due <= due) return;
    const token = {};
    timers.set(key, { signature, kind, due, token });
    cx.timer.after(delay, cx => {
      if (timers.get(key)?.token !== token) return;
      timers.delete(key);
      action(cx, true);
    });
  }

  collectSpaceNameRequests(allTerminals) {
    const groups = new Map();
    for (const terminal of allTerminals) {
      if (terminal.state === "finished") continue;
      const name = oneLine(terminal.labels?.[LABELS.spaceName]);
      if (!name) continue;
      const slash = terminal.address.indexOf("/");
      const machine = slash < 0 ? null : terminal.address.slice(0, slash);
      const key = JSON.stringify([machine, name]);
      const group = groups.get(key) ?? { machine, name, folder: terminal.cwd ?? "", addresses: [] };
      group.addresses.push(terminal.address);
      groups.set(key, group);
    }
    return groups;
  }

  processSpaceNameRequests(cx, allTerminals, allSpaces, allPanes) {
    this.closeDefaultTabs(allSpaces, allPanes);
    const groups = this.collectSpaceNameRequests(allTerminals);
    for (const key of this.spaceNamePending.keys()) if (!groups.has(key)) this.spaceNamePending.delete(key);
    for (const key of this.spaceNameTimers.keys()) if (!groups.has(key)) this.spaceNameTimers.delete(key);
    for (const key of this.spaceNameNotified) if (!groups.has(key)) this.spaceNameNotified.delete(key);
    for (const [key, group] of groups) {
      if (this.spaceNameBusy.has(key)) continue;
      const space = allSpaces.find(s => s.name === group.name && (s.machine ?? null) === group.machine);
      const kind = space ? "join" : "create";
      const signature = JSON.stringify([kind, space?.id ?? null, group.addresses]);
      const delay = this.spaceActionDelay(key, group, allSpaces, kind);
      this.scheduleTimer(cx, this.spaceNameTimers, key, signature, kind, delay, (cx, deferred) => {
        const liveSpaces = deferred ? spaces() : allSpaces;
        const liveGroup = deferred ? this.collectSpaceNameRequests(terminals()).get(key) : group;
        if (!liveGroup || this.spaceNameBusy.has(key)) return;
        const liveSpace = liveSpaces.find(s => s.name === liveGroup.name && (s.machine ?? null) === liveGroup.machine);
        if (liveSpace) {
          if (this.spaceNamePending.get(key)?.attempts && !this.defaultTabs.has(liveSpace.id)) {
            this.defaultTabs.set(liveSpace.id, { tabs: (liveSpace.tabs ?? []).map(tab => tab.id), at: Date.now() });
          }
          cx.spawn(async cx => this.joinSpace(cx, key, liveGroup, liveSpace));
          return;
        }
        if (kind !== "create") return;
        this.requestSpaceCreation(key, liveGroup);
      });
    }
  }

  requestSpaceCreation(key, group) {
    const pending = this.spaceNamePending.get(key) ?? { attempts: 0, at: 0 };
    if (pending.at && Date.now() - pending.at < 10000) return;
    if (pending.attempts >= 3) {
      if (!this.spaceNameNotified.has(key)) {
        this.spaceNameNotified.add(key);
        notify({
          title: "Shepherd",
          body: `Could not make space ${group.name}; the ${LABELS.spaceName} labels remain for inspection.`,
          level: "error",
        });
      }
      return;
    }
    pending.at = Date.now();
    pending.attempts += 1;
    this.spaceNamePending.set(key, pending);
    run("space.new", { name: group.name, folder: group.folder, machine: group.machine ?? "" });
  }

  closeDefaultTabs(allSpaces, allPanes) {
    for (const [id, entry] of this.defaultTabs) {
      const space = allSpaces.find(s => s.id === id);
      if (!space || Date.now() - entry.at > 60000) {
        this.defaultTabs.delete(id);
        continue;
      }
      const tabs = (space.tabs ?? []).map(tab => tab.id);
      if (!tabs.some(tab => !entry.tabs.includes(tab))) continue;
      for (const tab of entry.tabs) {
        const inTab = allPanes.filter(p => p.tab === tab);
        const idle = inTab.length > 0 && inTab.every(p => p.program?.shell && !p.program?.agent && p.status !== "working");
        if (tabs.includes(tab) && idle) run("tab.close", { id: tab });
      }
      this.defaultTabs.delete(id);
    }
  }

  async joinSpace(cx, key, group, space) {
    this.spaceNameBusy.add(key);
    const id = space.id.slice(space.id.indexOf("/") + 1);
    try {
      for (const address of group.addresses) {
        const result = await hc(["label", address, `${LABELS.herdrSpace}=${id}`, `${LABELS.spaceName}=`]);
        if (result.code !== 0) throw Error(result.stderr || `Could not move ${address} into space ${group.name}`);
      }
      this.spaceNamePending.delete(key);
    } catch (error) {
      notify({ title: "Shepherd", body: String(error.message ?? error), level: "error" });
    } finally {
      this.spaceNameBusy.delete(key);
      cx.notify();
    }
  }

  collectTabNameRequests(allTerminals, allPanes, allSpaces) {
    if (!allTerminals.some(t => TAB_NAME_LABELS.some(key => t.labels?.[key]))) return new Map();
    const paneByTerminal = new Map(allPanes.filter(pane => pane.terminal).map(pane => [pane.terminal, pane]));
    const tabEntries = new Map(allSpaces.flatMap(space => (space.tabs ?? []).map(tab => [tab.id, { space, tab }])));
    const requestsByTab = new Map();
    for (const terminal of allTerminals) {
      if (terminal.state === "finished") continue;
      const keys = TAB_NAME_LABELS.filter(key => typeof terminal.labels?.[key] === "string" && terminal.labels[key] !== "");
      const name = keys.map(key => oneLine(terminal.labels[key])).find(Boolean);
      if (!name) continue;
      // Only pane terminals rename their tab; background children are ignored.
      const pane = paneByTerminal.get(terminal.address);
      const entry = pane && tabEntries.get(pane.tab);
      if (!entry) continue;
      const group = requestsByTab.get(entry.tab.id) ?? { space: entry.space, tab: entry.tab, requests: [] };
      group.requests.push({ address: terminal.address, name, keys });
      requestsByTab.set(entry.tab.id, group);
    }
    return requestsByTab;
  }

  observeTabNameRequests(cx, requestsByTab) {
    const live = new Set();
    for (const [tabID, group] of requestsByTab) {
      live.add(tabID);
      const names = [...new Set(group.requests.map(r => r.name))].sort();
      const kind = names.length > 1 ? "conflict" : group.tab.name === names[0] ? "clear" : "rename";
      const signature = JSON.stringify([
        group.tab.name,
        group.requests.map(r => [r.address, r.name]).sort(([a], [b]) => a.localeCompare(b)),
      ]);
      const delay = kind === "conflict" ? 0 : this.tabActionDelay(tabID, group, kind);
      const unchanged = this.tabNameObserved.get(tabID) === signature;
      if (unchanged && !this.tabNameTimers.has(tabID)) continue;
      this.tabNameObserved.set(tabID, signature);
      this.scheduleTimer(cx, this.tabNameTimers, tabID, signature, kind, delay, (cx, deferred) => {
        const current = deferred ? this.collectTabNameRequests(terminals(), panes(), spaces()).get(tabID) : group;
        if (!current) return;
        cx.spawn(async cx => this.processTabNameGroup(cx, tabID, current));
      });
    }
    for (const tabID of this.tabNameObserved.keys()) {
      if (live.has(tabID)) continue;
      this.tabNameObserved.delete(tabID);
      this.tabNamePending.delete(tabID);
      this.tabNameTimers.delete(tabID);
      this.tabNameNotified.delete(tabID);
    }
  }

  async processTabNameGroup(cx, tabID, group) {
    if (this.tabNameBusy.has(tabID)) return;
    const names = [...new Set(group.requests.map(r => r.name))].sort();
    if (names.length > 1) {
      const signature = `conflict:${names.join("\u0000")}`;
      if (this.tabNameNotified.get(tabID) !== signature) {
        this.tabNameNotified.set(tabID, signature);
        notify({
          title: "Shepherd",
          body: `Conflicting ${LABELS.tabName} requests for tab ${group.tab.name}; use one name per tab.`,
          level: "warning",
        });
      }
      this.tabNamePending.delete(tabID);
      return;
    }

    const name = names[0];
    if (this.tabNameNotified.has(tabID) && this.tabNameNotified.get(tabID) !== `failed:${name}`) {
      this.tabNameNotified.delete(tabID);
    }
    if (group.tab.name !== name) {
      let pending = this.tabNamePending.get(tabID);
      if (pending?.name !== name) pending = { name, attempts: 0, at: 0 };
      if (pending.at && Date.now() - pending.at < 1500) return;
      if (pending.attempts >= 3) {
        const signature = `failed:${name}`;
        if (this.tabNameNotified.get(tabID) !== signature) {
          this.tabNameNotified.set(tabID, signature);
          notify({
            title: "Shepherd",
            body: `Could not apply the requested name to tab ${group.tab.name}; the label remains for inspection.`,
            level: "error",
          });
        }
        return;
      }
      pending.at = Date.now();
      pending.attempts += 1;
      this.tabNamePending.set(tabID, pending);
      run("tab.rename", { id: tabID, name });
      return;
    }

    this.tabNameBusy.add(tabID);
    try {
      for (const request of group.requests) {
        const result = await hc(["label", request.address, ...request.keys.map(key => `${key}=`)]);
        if (result.code !== 0) {
          throw Error(result.stderr || `Could not clear tab-name label from ${request.address}`);
        }
      }
      this.tabNamePending.delete(tabID);
      this.tabNameNotified.delete(tabID);
    } catch (error) {
      notify({ title: "Shepherd", body: String(error.message ?? error), level: "error" });
    } finally {
      this.tabNameBusy.delete(tabID);
      cx.notify();
    }
  }
}
