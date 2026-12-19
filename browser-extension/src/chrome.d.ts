// The few Chrome extension APIs Apply Pilot uses, typed narrowly (no @types/chrome dependency).

declare namespace chrome {
  namespace runtime {
    const id: string;
    type MessageSender = { id?: string; tab?: tabs.Tab; frameId?: number; url?: string; origin?: string; documentId?: string };
    function sendMessage(message: unknown): Promise<unknown>;
    function getURL(path: string): string;
    function getPlatformInfo(): Promise<unknown>;
    function getManifest(): { host_permissions?: string[] };
    const onInstalled: { addListener(callback: (details: { reason: string }) => void): void };
    const onMessage: {
      addListener(
        callback: (message: unknown, sender: MessageSender, sendResponse: (response: unknown) => void) => boolean | void
      ): void;
    };
  }
  namespace tabs {
    type Tab = { id?: number; url?: string; status?: string; windowId?: number; active?: boolean };
    type ChangeInfo = { url?: string; status?: string };
    function get(tabId: number): Promise<Tab>;
    function query(query: { active?: boolean; currentWindow?: boolean }): Promise<Tab[]>;
    function create(properties: { url: string; active?: boolean }): Promise<Tab>;
    function sendMessage(tabId: number, message: unknown, options: { frameId?: number; documentId?: string }): Promise<unknown>;
    const onUpdated: { addListener(callback: (tabId: number, changeInfo: ChangeInfo, tab: Tab) => void): void };
    const onRemoved: { addListener(callback: (tabId: number) => void): void };
  }
  namespace scripting {
    type InjectionResult = { documentId?: string; frameId: number; result?: unknown };
    function executeScript(injection: {
      target: { tabId: number; frameIds?: number[]; documentIds?: string[] };
      files?: string[];
      func?: (...args: never[]) => unknown;
    }): Promise<InjectionResult[]>;
  }
  namespace storage {
    type Area = {
      get(keys: string | string[] | null): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
      remove(keys: string | string[]): Promise<void>;
    };
    const local: Area;
    const session: Area;
  }
  namespace action {
    function setBadgeText(details: { tabId?: number; text: string }): Promise<void>;
    function setBadgeBackgroundColor(details: { tabId?: number; color: string }): Promise<void>;
    function setTitle(details: { tabId?: number; title: string }): Promise<void>;
    function setPopup(details: { tabId?: number; popup: string }): Promise<void>;
    const onClicked: { addListener(callback: (tab: tabs.Tab) => void): void };
  }
  namespace sidePanel {
    function setOptions(options: { tabId?: number; path?: string; enabled?: boolean }): Promise<void>;
    function open(options: { tabId?: number; windowId?: number }): Promise<void>;
  }
}
