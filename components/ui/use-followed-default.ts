import { useState } from "react";

// A choice that starts from a default the server sends and holds only while that default is the
// same. When a refresh brings a new one (a document was written or attached), the choice gives way
// to it; plain state kept the version the page opened with until a reload (live case 2026-12-16).
// While held (the user is confirming what they sent), a new default waits until the hold ends.
export function useFollowedDefault<T>(fallback: T, held = false): [T, (value: T) => void] {
  const [followed, setFollowed] = useState(fallback);
  const [choice, setChoice] = useState<{ value: T; from: T } | null>(null);
  if (!held && followed !== fallback) setFollowed(() => fallback);
  const from = held ? followed : fallback;
  return [choice && choice.from === from ? choice.value : from, (value) => setChoice({ value, from })];
}
