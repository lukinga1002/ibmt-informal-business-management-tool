import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { PILOT_COUNCILS } from '@/config/r3';
import { councilChoices } from '@/lib/councilChoices';

/** The councils open for registration in this app: `state` is loading, ready, empty or error. */
export function useCouncilChoices() {
  const [result, setResult] = useState({ state: 'loading', councils: [] });
  useEffect(() => {
    let active = true;
    base44.entities.Council.list('name', 500)
      .then((page) => {
        if (!active) return;
        const councils = councilChoices(PILOT_COUNCILS, Array.isArray(page) ? page : page.items || []);
        setResult({ state: councils.length ? 'ready' : 'empty', councils });
      })
      .catch(() => { if (active) setResult({ state: 'error', councils: [] }); });
    return () => { active = false; };
  }, []);
  return result;
}
