"use client";

// OWNED BY: DEV 3 (see DEV3_MISSION_CONTROL.md)
// Plain-language "house rules" per agent, e.g. "Only spend on groceries".
//
// PREVIEW: the contracts have no field for these yet, so they are kept in this
// browser only and are NOT sent to the Chief. Wiring them up needs a contract
// field (proposal: `house_rules: string[]` on AgentProfile, copied into each
// passport's signed payload and passed to the semantic judge with mandate_intent).

import { useCallback, useEffect, useState } from "react";

export interface HouseRule {
  id: string;
  text: string;
  createdAt: number;
}

const KEY = "agent-passport:house-rules:v1";
const EVENT = "agent-passport:house-rules-changed";

type Store = Record<string, HouseRule[]>;

function read(): Store {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Store) : {};
  } catch {
    return {};
  }
}

function write(store: Store) {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(store));
  } catch {
    // Storage unavailable (private mode etc.) — rules stay in memory for this session.
  }
  window.dispatchEvent(new Event(EVENT));
}

export const RULE_SUGGESTIONS = [
  "Only spend on groceries",
  "No single purchase over $50",
  "Never push straight to the main branch",
  "Ask before emailing anyone new",
];

export function useHouseRules(agentId: string) {
  const [rules, setRules] = useState<HouseRule[]>([]);

  useEffect(() => {
    const sync = () => setRules(read()[agentId] ?? []);
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("storage", sync);
    };
  }, [agentId]);

  const addRule = useCallback(
    (text: string) => {
      const clean = text.trim().replace(/\s+/g, " ");
      if (!clean) return;
      const store = read();
      const list = store[agentId] ?? [];
      if (list.some((r) => r.text.toLowerCase() === clean.toLowerCase())) return;
      store[agentId] = [
        ...list,
        { id: `rule_${Date.now().toString(36)}`, text: clean, createdAt: Date.now() },
      ];
      write(store);
    },
    [agentId]
  );

  const removeRule = useCallback(
    (id: string) => {
      const store = read();
      store[agentId] = (store[agentId] ?? []).filter((r) => r.id !== id);
      write(store);
    },
    [agentId]
  );

  return { rules, addRule, removeRule };
}
