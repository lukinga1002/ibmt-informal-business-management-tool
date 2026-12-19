import { useEffect, useRef, useState } from 'react';
import { base44 } from '@/api/base44Client';

/**
 * Starts a registration form's council-sharing box at the person's current
 * choice from the consent log, so submitting the form states that choice and
 * an untick is a real withdrawal. Off for a helper filing for someone else:
 * the signed-in helper's own choice must never prefill another person's form. Once the person touches the box, it is theirs.
 */
export function useCouncilSharingChoice(setConsent, { enabled = true } = {}) {
  const touched = useRef(false);
  const [current, setCurrent] = useState(null);
  useEffect(() => {
    let active = true;
    if (!enabled) return undefined;
    base44.functions
      .invoke('privacyDesk', { action: 'myConsents' })
      .then((response) => {
        if (!active) return;
        const granted = Boolean(response?.data?.choices?.council_sharing);
        setCurrent(granted);
        if (!touched.current) setConsent((prior) => ({ ...prior, council_sharing: granted }));
      })
      .catch(() => { if (active) setCurrent(null); });
    return () => { active = false; };
  }, [setConsent, enabled]);
  return { current, touch: () => { touched.current = true; } };
}
