import { useCallback, useEffect, useState } from 'react';
import { base44 } from '@/api/base44Client';
import { callFn, errorText } from '@/lib/r4';
import { formatDateTime } from '@/lib/format';
import { useT } from '@/i18n/I18nContext';
import PageHeader from '@/components/ibmt/PageHeader';
import SectionCard from '@/components/ibmt/SectionCard';
import Field, { SelectControl } from '@/components/ibmt/Field';
import { Button } from '@/components/ui/button';

/** Roles with screens in this release. The others can only be listed or removed. */
const OFFERED = ['council_official', 'mtaa_officer', 'district_commissioner', 'regional_commissioner', 'agent'];
const EMPTY = { email: '', ibmt_role: '', council_id: '', wards: '', district: '', region: '', reason: '' };

/** Admin: who holds an official role, giving and removing roles, and moving old ones. */
export default function RoleAdmin() {
  const { t, lang } = useT();
  const [grants, setGrants] = useState(null);
  const [candidates, setCandidates] = useState(null);
  const [councils, setCouncils] = useState([]);
  const [form, setForm] = useState(EMPTY);
  const [removing, setRemoving] = useState(null);
  const [removeReason, setRemoveReason] = useState('');
  const [ticked, setTicked] = useState([]);
  const [moveReason, setMoveReason] = useState('');
  const [moved, setMoved] = useState([]);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState(null);
  const label = (person) => person.name || person.email || t('roleAdmin.unnamed');
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  const load = useCallback(async () => {
    const [active, old] = await Promise.all([
      callFn('roleGrant', { action: 'list' }),
      // Without names this is a dry run: it grants nothing.
      callFn('roleGrant', { action: 'migrateProfiles' }),
    ]);
    setGrants(active.grants);
    setCandidates(old.candidates);
  }, []);

  useEffect(() => {
    load().catch((err) => setError({ err }));
    base44.entities.Council.list('name', 500)
      .then((page) => setCouncils(Array.isArray(page) ? page : page.items || []))
      .catch((err) => setError({ err }));
  }, [load]);

  const run = async (payload, after) => {
    setBusy(true);
    setError(null);
    setDone('');
    setMoved([]);
    try {
      const data = await callFn('roleGrant', payload);
      after(data);
      await load();
    } catch (err) {
      setError({ err });
    } finally {
      setBusy(false);
    }
  };

  const give = () =>
    run(
      { action: 'grant', ...form, ward_ids: form.wards.split(',').map((ward) => ward.trim()).filter(Boolean) },
      () => {
        setForm(EMPTY);
        setDone(t('roleAdmin.granted'));
      },
    );
  const remove = (id) =>
    run({ action: 'revoke', id, reason: removeReason }, () => {
      setRemoving(null);
      setRemoveReason('');
      setDone(t('roleAdmin.revoked'));
    });
  const move = () =>
    run({ action: 'migrateProfiles', subject_ids: ticked, reason: moveReason }, (data) => {
      setMoved(data.results.map((row) => ({ ...row, who: label(candidates.find((c) => c.subject_id === row.subject_id) || {}) })));
      setTicked([]);
      setMoveReason('');
    });
  const area = (row) =>
    [row.council_name || councils.find((c) => c.id === row.council_id)?.name, ...(row.ward_ids || []), row.district, row.region]
      .filter(Boolean)
      .join(' · ');

  return (
    <div className="space-y-6">
      <PageHeader title={t('roleAdmin.title')} lede={t('roleAdmin.lede')} />
      {error && <p role="alert" className="text-[13px] font-medium text-destructive">{errorText(error)}</p>}
      {done && <p role="status" className="text-[13px] font-medium">{done}</p>}

      <SectionCard title={t('roleAdmin.active')} description={t('roleAdmin.activeBody')}>
        {grants?.length === 0 && <p className="text-[13px]">{t('roleAdmin.noneActive')}</p>}
        <ul className="divide-y divide-border">
          {(grants || []).map((grant) => (
            <li key={grant.id} className="space-y-2 py-3 text-[13px]">
              <p className="break-words font-semibold">{label(grant)}</p>
              {grant.name && <p className="ibmt-hint break-words">{grant.email}</p>}
              <p>{[t(`roleAdmin.role.${grant.ibmt_role}`), area(grant)].filter(Boolean).join(' · ')}</p>
              {grant.granted_at && <p className="ibmt-hint">{t('roleAdmin.since', { when: formatDateTime(grant.granted_at, lang) })}</p>}
              {removing === grant.id ? (
                <div className="space-y-2">
                  <Field label={t('roleAdmin.reason')} hint={t('roleAdmin.reasonHint')} value={removeReason} onChange={(event) => setRemoveReason(event.target.value)} />
                  <div className="flex flex-wrap gap-3">
                    <Button type="button" variant="destructive" disabled={busy || removeReason.trim().length < 10} onClick={() => remove(grant.id)}>
                      {t('roleAdmin.revokeConfirm')}
                    </Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => setRemoving(null)}>{t('common.cancel')}</Button>
                  </div>
                </div>
              ) : (
                <Button type="button" variant="outline" disabled={busy} onClick={() => { setRemoving(grant.id); setRemoveReason(''); }}>
                  {t('roleAdmin.revoke')}
                </Button>
              )}
            </li>
          ))}
        </ul>
      </SectionCard>

      <SectionCard title={t('roleAdmin.grantTitle')} description={t('roleAdmin.grantBody')}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('roleAdmin.email')} type="email" autoComplete="off" value={form.email} onChange={set('email')} />
          <Field label={t('roleAdmin.roleLabel')}>
            {(props) => (
              <SelectControl {...props} value={form.ibmt_role} onChange={set('ibmt_role')}>
                <option value="">{t('roleAdmin.choose')}</option>
                {OFFERED.map((role) => <option key={role} value={role}>{t(`roleAdmin.role.${role}`)}</option>)}
              </SelectControl>
            )}
          </Field>
          {['council_official', 'mtaa_officer'].includes(form.ibmt_role) && (
            <Field label={t('roleAdmin.council')}>
              {(props) => (
                <SelectControl {...props} value={form.council_id} onChange={set('council_id')}>
                  <option value="">{t('roleAdmin.choose')}</option>
                  {councils.map((council) => <option key={council.id} value={council.id}>{council.name}</option>)}
                </SelectControl>
              )}
            </Field>
          )}
          {form.ibmt_role === 'mtaa_officer' && <Field label={t('roleAdmin.wards')} value={form.wards} onChange={set('wards')} />}
          {form.ibmt_role === 'district_commissioner' && <Field label={t('roleAdmin.district')} value={form.district} onChange={set('district')} />}
          {form.ibmt_role === 'regional_commissioner' && <Field label={t('roleAdmin.region')} value={form.region} onChange={set('region')} />}
          <Field label={t('roleAdmin.reason')} hint={t('roleAdmin.reasonHint')} value={form.reason} onChange={set('reason')} />
        </div>
        <Button type="button" className="mt-4" disabled={busy || !form.email.trim() || !form.ibmt_role || form.reason.trim().length < 10} onClick={give}>
          {t('roleAdmin.grant')}
        </Button>
      </SectionCard>

      <SectionCard title={t('roleAdmin.migrateTitle')} description={t('roleAdmin.migrateBody')}>
        {candidates?.length === 0 && <p className="text-[13px]">{t('roleAdmin.noCandidates')}</p>}
        {(candidates || []).map((person) => (
          <label key={person.subject_id} className="flex gap-3 py-2 text-[13px]">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4 shrink-0"
              disabled={person.is_me}
              checked={ticked.includes(person.subject_id)}
              onChange={(event) =>
                setTicked((list) => (event.target.checked ? [...list, person.subject_id] : list.filter((id) => id !== person.subject_id)))
              }
            />
            <span className="min-w-0 break-words">
              <span className="font-semibold">{label(person)}</span>
              {person.name && <span className="ibmt-hint block">{person.email}</span>}
              <span className="block">{[t(`roleAdmin.role.${person.profile_role}`), area(person)].filter(Boolean).join(' · ')}</span>
              {person.is_me && <span className="ibmt-hint block">{t('roleAdmin.isMe')}</span>}
            </span>
          </label>
        ))}
        {candidates?.length > 0 && (
          <div className="mt-3 space-y-3">
            <Field label={t('roleAdmin.reason')} hint={t('roleAdmin.reasonHint')} value={moveReason} onChange={(event) => setMoveReason(event.target.value)} />
            <Button type="button" disabled={busy || !ticked.length || moveReason.trim().length < 10} onClick={move}>{t('roleAdmin.migrate')}</Button>
          </div>
        )}
        {moved.map((row) => (
          <p key={row.subject_id} role="status" className="text-[13px]">{row.who} · {t(`roleAdmin.result.${row.result}`)}</p>
        ))}
      </SectionCard>
    </div>
  );
}
