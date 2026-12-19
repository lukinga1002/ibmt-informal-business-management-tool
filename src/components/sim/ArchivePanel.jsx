import { useState } from 'react';
import { useT } from '@/i18n/I18nContext';
import { callFn, errorText } from '@/lib/r4';
import { formatDateTime } from '@/lib/format';
import SectionCard from '@/components/ibmt/SectionCard';
import Notice from '@/components/ibmt/Notice';
import Field, { TextArea } from '@/components/ibmt/Field';
import { Button } from '@/components/ui/button';

const LINK_LABEL = {
  Lease: { en: 'leases', sw: 'mikataba' },
  Tenancy: { en: 'tenancies', sw: 'upangaji' },
  RentPayment: { en: 'rent payments', sw: 'malipo ya kodi' },
  Listing: { en: 'listings', sw: 'matangazo' },
  Mandate: { en: 'agent mandates', sw: 'mamlaka ya madalali' },
  TenantIntake: { en: 'tenant intakes', sw: 'maombi ya wapangaji' },
  TenantSelfRegistration: { en: 'tenant self-registrations', sw: 'usajili binafsi wa wapangaji' },
  Viewing: { en: 'viewings', sw: 'matembezi ya kuona' },
  PayoutAccountChange: { en: 'payout records', sw: 'kumbukumbu za malipo kwa mmiliki' },
  SimSettlement: { en: 'settlements', sw: 'malipo ya mwisho' },
  SimRecoveryException: { en: 'recovery exceptions', sw: 'kasoro za urejeshaji' },
  OpenVerificationCase: { en: 'open registration checks', sw: 'ukaguzi wa usajili unaoendelea' },
};

/**
 * Admin: archive a duplicate property left by a test run. Archiving hides it
 * from working lists; nothing is deleted and Restore undoes it. The server
 * refuses unless a live twin remains and nothing that binds a person or moves
 * money points at the record.
 */
export default function ArchivePanel() {
  const { tt, lang } = useT();
  const [propertyId, setPropertyId] = useState('');
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  const [error, setError] = useState(null);

  const run = async (action) => {
    setBusy(true);
    setError(null);
    setDone('');
    try {
      const data = await callFn('recordArchive', { action, property_id: propertyId.trim(), reason });
      setPreview(data);
      if (action === 'archive') setDone(tt({ en: 'Archived. Nothing was deleted.', sw: 'Imehifadhiwa kando. Hakuna kilichofutwa.' }));
      if (action === 'restore') setDone(tt({ en: 'Restored to the working lists.', sw: 'Imerudishwa kwenye orodha za kazi.' }));
      if (action !== 'preview') setReason('');
    } catch (err) {
      setError({ err });
    } finally {
      setBusy(false);
    }
  };

  const links = Object.entries(preview?.blocking_links || {});
  const archived = Boolean(preview?.property?.archived_at);
  const canArchive = preview && !archived && preview.live_twin && !links.length && reason.trim().length >= 10;
  const canRestore = preview && archived && reason.trim().length >= 10;

  return (
    <SectionCard
      title={tt({ en: 'Test data: archive a duplicate property', sw: 'Data ya majaribio: hifadhi kando jengo lililojirudia' })}
      description={tt({
        en: 'Hides a duplicate from working lists. Nothing is deleted, the audit log records who did it and why, and Restore undoes it.',
        sw: 'Huficha nakala iliyojirudia kwenye orodha za kazi. Hakuna kinachofutwa, kumbukumbu ya ukaguzi inaandika nani na kwa nini, na Rudisha hutengua.',
      })}
    >
      <div className="grid gap-4">
        <Field
          label={tt({ en: 'Property record id', sw: 'Namba ya kumbukumbu ya jengo' })}
          value={propertyId}
          onChange={(event) => {
            setPropertyId(event.target.value);
            setPreview(null);
          }}
          autoComplete="off"
        />
        <div>
          <Button type="button" variant="outline" disabled={busy || !propertyId.trim()} onClick={() => run('preview')}>
            {tt({ en: 'Check the record', sw: 'Kagua kumbukumbu' })}
          </Button>
        </div>

        {preview && (
          <div className="space-y-2 border p-3 text-sm" role="status">
            <p className="font-medium">
              {preview.property.name} · {preview.property.property_ref}
            </p>
            <p>
              {tt({ en: 'Created', sw: 'Iliundwa' })}: {formatDateTime(preview.property.created_date, lang)}
            </p>
            <p>
              {tt({ en: 'Units', sw: 'Vitengo' })}: {preview.units.map((unit) => `${unit.unit_name || '—'} (${unit.unit_ref})`).join(', ') || '—'}
            </p>
            <p>
              {preview.live_twin
                ? tt({ en: 'A live record with the same reference and owner stays in place.', sw: 'Kumbukumbu hai yenye namba na mmiliki yuleyule inabaki.' })
                : tt({ en: 'No live twin: this is not a duplicate and cannot be archived.', sw: 'Hakuna pacha hai: hii si nakala na haiwezi kuhifadhiwa kando.' })}
            </p>
            {links.length > 0 && (
              <Notice tone="danger">
                {tt({ en: 'Still in use, so it cannot be archived:', sw: 'Bado inatumika, kwa hiyo haiwezi kuhifadhiwa kando:' })}{' '}
                {links.map(([name, count]) => `${count} ${tt(LINK_LABEL[name] || { en: name, sw: name })}`).join(', ')}
              </Notice>
            )}
            {archived && (
              <p>
                {tt({ en: 'Archived', sw: 'Ilihifadhiwa kando' })}: {formatDateTime(preview.property.archived_at, lang)} · {preview.property.archived_reason}
              </p>
            )}
          </div>
        )}

        {preview && (
          <Field label={tt({ en: 'Reason (required, at least 10 characters)', sw: 'Sababu (inahitajika, herufi 10 au zaidi)' })}>
            {({ id, describedBy, invalid }) => (
              <TextArea id={id} describedBy={describedBy} invalid={invalid} value={reason} onChange={(event) => setReason(event.target.value)} rows={3} />
            )}
          </Field>
        )}

        {preview && !archived && (
          <div>
            <Button type="button" disabled={busy || !canArchive} onClick={() => run('archive')}>
              {tt({ en: 'Archive this duplicate', sw: 'Hifadhi kando nakala hii' })}
            </Button>
          </div>
        )}
        {preview && archived && (
          <div>
            <Button type="button" variant="outline" disabled={busy || !canRestore} onClick={() => run('restore')}>
              {tt({ en: 'Restore', sw: 'Rudisha' })}
            </Button>
          </div>
        )}

        {done && (
          <div role="status">
            <Notice tone="positive">{done}</Notice>
          </div>
        )}
        {error && (
          <div role="alert">
            <Notice tone="danger">{errorText(error)}</Notice>
          </div>
        )}
      </div>
    </SectionCard>
  );
}
