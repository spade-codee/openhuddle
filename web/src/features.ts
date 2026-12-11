// Optional server features (GET /api/features), fetched once per page load.
import { useEffect, useState } from 'react';

export type Features = { aiNotes: boolean };
const NONE: Features = { aiNotes: false };
let cached: Promise<Features> | null = null;

export function loadFeatures(): Promise<Features> {
  cached ??= fetch('/api/features')
    .then((r) => (r.ok ? r.json() : NONE))
    .then((f: Partial<Features>) => ({ ...NONE, ...f }))
    .catch(() => NONE);
  return cached;
}

export function useFeatures(): Features {
  const [f, setF] = useState(NONE);
  useEffect(() => {
    let live = true;
    loadFeatures().then((x) => live && setF(x));
    return () => {
      live = false;
    };
  }, []);
  return f;
}
