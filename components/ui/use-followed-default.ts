import { useState } from "react";

// A choice that starts from a default the server sends and holds only while that default is the
// same. When a refresh brings a new one (a document was written or attached), the choice gives way
// to it; plain state kept the version the page opened with until a reload (live case 2026-12-16).
export function useFollowedDefault<T>(fallback: T): [T, (value: T) => void] {
  const [choice, setChoice] = useState<{ value: T; from: T } | null>(null);
  return [choice && choice.from === fallback ? choice.value : fallback, (value) => setChoice({ value, from: fallback })];
}
