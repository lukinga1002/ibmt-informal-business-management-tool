import { useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { appParams } from '@/lib/app-params';
import { createLocalCouncil, isLocalSimulation } from '@/lib/localSimulation';
import { errorText } from '@/lib/r4';
import { useT } from '@/i18n/I18nContext';
import { Button } from '@/components/ui/button';

export default function SimulationCouncilPicker({ value, onChange }) {
  const { t } = useT();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const environment = [import.meta.env.DEV, window.location.href, appParams.appBaseUrl];
  async function load() {
    setLoading(true);
    setError(null);
    try {
      const page = await base44.entities.Council.list('name', 500);
      setList(Array.isArray(page) ? page : page.items || []);
    } catch (issue) { setError({ err: issue }); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    load();
    window.addEventListener('simulation-councils-changed', load);
    return () => window.removeEventListener('simulation-councils-changed', load);
  }, []);
  async function create() {
    setBusy(true);
    setError(null);
    try {
      const council = await createLocalCouncil(base44, environment);
      onChange(council.id);
      window.dispatchEvent(new Event('simulation-councils-changed'));
    } catch (issue) { setError({ err: issue }); }
    finally { setBusy(false); }
  }
  return (
    <div className="space-y-3">
      <label className="block">
        {t('councilPicker.label')}
        <select value={value} onChange={(event) => onChange(event.target.value)}
          disabled={loading || !list.length}
          className="mt-2 block min-h-11 w-full rounded-md border border-input bg-background px-3 text-base text-navy">
          <option value="">{loading ? t('councilPicker.loading') : t('councilPicker.choose')}</option>
          {list.map((council) => <option key={council.id} value={council.id}>{council.name}</option>)}
        </select>
      </label>
      {!loading && !error && !list.length && <p role="status">{t('councilPicker.none')}</p>}
      {!loading && !error && !list.length && isLocalSimulation(...environment) && (
        <div className="space-y-2">
          <p>{t('councilPicker.localNote')}</p>
          <Button onClick={create} disabled={busy}>{busy ? t('councilPicker.creating') : t('councilPicker.create')}</Button>
        </div>
      )}
      {error && <p role="alert">{errorText(error)}</p>}
      <Button variant="outline" onClick={load} disabled={loading || busy}>{t('councilPicker.reload')}</Button>
    </div>
  );
}
