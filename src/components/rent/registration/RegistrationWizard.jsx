import { useEffect, useState } from 'react';
import { CheckCircle2, FileUp, ShieldCheck } from 'lucide-react';
import { base44 } from '@/api/base44Client';
import { Button } from '@/components/ui/button';
import Field, { TextInput, SelectControl } from '@/components/ibmt/Field';
import Notice from '@/components/ibmt/Notice';
import { DISCLAIMER, EVIDENCE_OPTIONS } from '@/config/r3';
import { useCouncilChoices } from '@/hooks/useCouncilChoices';
import { useCouncilSharingChoice } from '@/hooks/useCouncilSharingChoice';
import OtpConfirm from './OtpConfirm';
import { errorText } from '@/lib/r4';
import { personNameOf } from '@/lib/personName';
import { useT } from '@/i18n/I18nContext';

/** Version of the registration consent wording below; recorded with the language. */
const CONSENT_TEXT_VERSION = 'wizard-consent-3';

const STEPS = ['wizard.steps.place', 'wizard.steps.documents', 'wizard.steps.consent', 'wizard.steps.send'];

/**
 * One registration form for every channel: the landlord alone, an authorised
 * helper, or a proxy. A helper can never approve anything — only the mtaa
 * officer decides, and the landlord confirms by code first.
 */
export default function RegistrationWizard({ channel = 'self', landlordId = '', landlordName = '', onDone }) {
  const { t, tt, lang } = useT();
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [result, setResult] = useState(null);
  const [uploads, setUploads] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [form, setForm] = useState({
    council_id: '',
    ward: '',
    mtaa: '',
    address: '',
    tanesco_meter: '',
    unit_type: 'house',
    bedrooms: '2',
    rent_amount: '',
    occupancy: 'vacant',
    landlord_name: landlordName,
    landlord_phone: '',
    helper_licence: '',
    helper_relation: '',
  });
  const [consent, setConsent] = useState({ core: false, council_sharing: false });
  // Starts at the current choice; for a helper filing for someone else the
  // server keeps the tick on the case only and never changes their consent log.
  const sharingChoice = useCouncilSharingChoice(setConsent, { enabled: channel === 'self' });

  // A landlord registering their own unit gives the name printed on the case,
  // the lease and the certificate. The profile name starts the field only when
  // it is a real name, never the first part of the email address.
  const [selfEmail, setSelfEmail] = useState('');
  useEffect(() => {
    if (channel !== 'self') return undefined;
    let active = true;
    base44.auth
      .me()
      .then((me) => {
        if (!active || !me) return;
        setSelfEmail(me.email || '');
        const known = personNameOf(me.full_name, me.email);
        if (known) setForm((prev) => (prev.landlord_name ? prev : { ...prev, landlord_name: known }));
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [channel]);
  const ownerName = personNameOf(form.landlord_name, channel === 'self' ? selfEmail : '');

  // Until a ward is chosen, the first ward of the first council this app holds.
  const { state: councilState, councils } = useCouncilChoices();
  const council = councils.find((item) => item.council_id === form.council_id) || councils[0];
  const ward = form.ward || council?.wards[0] || '';
  const set = (patch) => setForm((prev) => ({ ...prev, ...patch }));

  const addDocument = async (event, kind) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const { file_uri } = await base44.integrations.Core.UploadPrivateFile({ file });
      setUploads((prev) => [...prev, { kind, uri: file_uri, label: file.name }]);
    } catch (err) {
      setError({ key: 'wizard.uploadFailed' });
    } finally {
      setUploading(false);
      event.target.value = '';
    }
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const response = await base44.functions.invoke('registerUnit', {
        channel,
        ward,
        mtaa: form.mtaa,
        region: council.region,
        district: council.district,
        council_id: council.council_id,
        address: form.address,
        tanesco_meter: form.tanesco_meter,
        unit_type: form.unit_type,
        bedrooms: Number(form.bedrooms) || 0,
        rent_amount: Number(form.rent_amount) || 0,
        occupancy: form.occupancy,
        landlord_name: form.landlord_name,
        landlord_phone: form.landlord_phone,
        landlord_id: channel === 'self' ? '' : landlordId,
        helper_licence: form.helper_licence,
        helper_relation: form.helper_relation,
        evidence: uploads,
        consent: { core: consent.core, council_sharing: consent.council_sharing, language: lang, text_version: CONSENT_TEXT_VERSION },
      });
      setResult(response.data);
      onDone?.(response.data);
    } catch (err) {
      setError({ err });
    } finally {
      setBusy(false);
    }
  };

  if (result) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-border bg-card p-5">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-5 w-5 text-success" aria-hidden="true" />
            <div>
              <h3 className="font-heading text-[15px] font-semibold text-navy">{t('wizard.received')}</h3>
              <p className="ibmt-num mt-1 text-[13px]">{result.case_ref}</p>
              <p className="mt-1 text-[13px] text-muted-foreground">
                {t('wizard.receivedBody', { unit: result.unit_ref })}
              </p>
              {result.consent_received && (
                <p className="mt-1 text-[13px] text-muted-foreground">
                  {t(result.consent_received.council_sharing ? 'wizard.sharingRecordedOn' : 'wizard.sharingRecordedOff')}
                </p>
              )}
            </div>
          </div>
        </div>

        {result.duplicate?.flagged && (
          <Notice tone="caution" title={t('wizard.duplicateTitle')}>
            {t('wizard.duplicateBody')}
          </Notice>
        )}

        {result.otp?.required && !result.otp?.code && (
          <Notice tone="policy">{t('wizard.ownerGotCode')}</Notice>
        )}

        {result.otp?.required && (
          <OtpConfirm
            caseId={result.case_id}
            channel={channel}
            demoCode={result.otp.code}
            onConfirmed={() => window.location.assign('/rent/landlord/portfolio')}
          />
        )}

        <Notice tone="privacy">{tt(DISCLAIMER)}</Notice>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <ol className="flex flex-wrap gap-2">
        {STEPS.map((label, index) => (
          <li
            key={label}
            className={`rounded-sm border px-2 py-1 text-[11px] font-medium ${
              index === step ? 'border-navy bg-navy text-primary-foreground' : 'border-border text-muted-foreground'
            }`}
          >
            {index + 1}. {t(label)}
          </li>
        ))}
      </ol>

      {step === 0 && ['empty', 'error'].includes(councilState) && (
        <Notice tone="caution">{t(`join.councils.${councilState}`)}</Notice>
      )}

      {step === 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('wizard.ward')}>
            {(props) => (
              <SelectControl
                {...props}
                disabled={!council}
                value={council ? `${council.council_id}|${ward}` : ''}
                onChange={(event) => {
                  const [councilId, name] = event.target.value.split('|');
                  set({ council_id: councilId, ward: name });
                }}
              >
                {councils.map((item) => (
                  <optgroup key={item.council_id} label={item.name}>
                    {item.wards.map((name) => (
                      <option key={name} value={`${item.council_id}|${name}`}>
                        {name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </SelectControl>
            )}
          </Field>
          <Field label={t('wizard.mtaa')}>
            {(props) => <TextInput {...props} value={form.mtaa} onChange={(event) => set({ mtaa: event.target.value })} />}
          </Field>
          <Field label={t('wizard.address')} required>
            {(props) => (
              <TextInput
                {...props}
                value={form.address}
                onChange={(event) => set({ address: event.target.value })}
                placeholder={t('wizard.addressPlaceholder')}
              />
            )}
          </Field>
          <Field label={t('wizard.meter')}>
            {(props) => (
              <TextInput
                {...props}
                className={`${props.className} ibmt-num`}
                value={form.tanesco_meter}
                onChange={(event) => set({ tanesco_meter: event.target.value })}
              />
            )}
          </Field>
          <Field label={t('wizard.unitType')}>
            {(props) => (
              <SelectControl {...props} value={form.unit_type} onChange={(event) => set({ unit_type: event.target.value })}>
                <option value="room">{t('leaseNew.unitType.room')}</option>
                <option value="flat">{t('leaseNew.unitType.flat')}</option>
                <option value="house">{t('leaseNew.unitType.house')}</option>
                <option value="shop">{t('leaseNew.unitType.shop')}</option>
              </SelectControl>
            )}
          </Field>
          <Field label={t('joinRent.monthlyRent')} required>
            {(props) => (
              <TextInput
                {...props}
                className={`${props.className} ibmt-num`}
                inputMode="numeric"
                value={form.rent_amount}
                onChange={(event) => set({ rent_amount: event.target.value.replace(/[^0-9]/g, '') })}
              />
            )}
          </Field>
          <Field label={t(channel === 'self' ? 'wizard.yourName' : 'wizard.ownerName')} required hint={t('wizard.nameHint')}>
            {(props) => (
              <TextInput {...props} autoComplete="name" value={form.landlord_name} onChange={(event) => set({ landlord_name: event.target.value })} />
            )}
          </Field>
          {channel !== 'self' && (
            <>
              <Field label={t('wizard.ownerPhone')} required hint={t('wizard.ownerPhoneHint')}>
                {(props) => (
                  <TextInput
                    {...props}
                    className={`${props.className} ibmt-num`}
                    value={form.landlord_phone}
                    onChange={(event) => set({ landlord_phone: event.target.value })}
                  />
                )}
              </Field>
              <Field label={channel === 'proxy' ? t('wizard.relation') : t('wizard.licence')}>
                {(props) => (
                  <TextInput
                    {...props}
                    value={channel === 'proxy' ? form.helper_relation : form.helper_licence}
                    onChange={(event) =>
                      set(channel === 'proxy' ? { helper_relation: event.target.value } : { helper_licence: event.target.value })
                    }
                  />
                )}
              </Field>
            </>
          )}
        </div>
      )}

      {step === 1 && (
        <div className="space-y-2">
          {EVIDENCE_OPTIONS.map((option) => {
            const added = uploads.filter((item) => item.kind === option.kind);
            return (
              <div key={option.kind} className="rounded-md border border-border px-4 py-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[13px] font-medium">
                      {tt(option)}
                    </p>
                    {added.length > 0 && (
                      <p className="mt-1 text-[11px] text-success">
                        {t('wizard.added', { count: added.length, files: added.map((item) => item.label).join(', ') })} {t('parked.storedPrivately')}
                      </p>
                    )}
                  </div>
                  <label className="ibmt-tap inline-flex cursor-pointer items-center gap-2 rounded-md border border-input px-3 text-[12px] font-medium">
                    <FileUp className="h-4 w-4" aria-hidden="true" />
                    {t('common.add')}
                    <input
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="sr-only"
                      onChange={(event) => addDocument(event, option.kind)}
                      disabled={uploading}
                    />
                  </label>
                </div>
              </div>
            );
          })}
          <p className="ibmt-hint">{t('wizard.oneDocument')}</p>
        </div>
      )}

      {step === 2 && (
        <div className="space-y-3">
          <label className="flex items-start gap-3 rounded-md border border-border px-4 py-3">
            <input
              type="checkbox"
              checked={consent.core}
              onChange={(event) => {
                const checked = event.target.checked;
                setConsent((prior) => ({ ...prior, core: checked }));
              }}
              className="mt-1"
            />
            <span className="text-[13px] leading-relaxed">
              <strong>{t('join.consent.requiredLabel')}</strong> {t('wizard.consentCore')}
            </span>
          </label>
          <label className="flex items-start gap-3 rounded-md border border-border px-4 py-3">
            <input
              type="checkbox"
              checked={consent.council_sharing}
              onChange={(event) => {
                const checked = event.target.checked;
                sharingChoice.touch();
                setConsent((prior) => ({ ...prior, council_sharing: checked }));
              }}
              className="mt-1"
            />
            <span className="text-[13px] leading-relaxed">
              <strong>{t('join.consent.optionalLabel')}</strong> {t('wizard.consentSharing', { council: council?.name || '' })}
              {channel === 'self' && <span className="ibmt-hint mt-1 block">{t('join.consent.sharingCurrent')}</span>}
            </span>
          </label>
          <Notice tone="privacy">{tt(DISCLAIMER)}</Notice>
        </div>
      )}

      {step === 3 && (
        <dl className="divide-y divide-border rounded-md border border-border text-[13px]">
          {[
            ['wizard.summary.ward', ward],
            ['wizard.summary.mtaa', form.mtaa],
            ['wizard.summary.address', form.address],
            ['wizard.summary.meter', form.tanesco_meter || '—'],
            ['wizard.summary.rent', `${Number(form.rent_amount || 0).toLocaleString('en-US')} TZS`],
            ['wizard.summary.documents', `${uploads.length}`],
            ['wizard.summary.owner', ownerName || '—'],
            ['wizard.summary.consentCore', t(consent.core ? 'wizard.summary.yes' : 'wizard.summary.no')],
            ['wizard.summary.consentSharing', t(consent.council_sharing ? 'wizard.summary.yes' : 'wizard.summary.no')],
          ].map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-4 px-4 py-2">
              <dt className="text-muted-foreground">{t(label)}</dt>
              <dd className="ibmt-num text-right">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {error && (
        <p role="alert" className="text-[12px] font-medium text-destructive">
          {errorText(error)}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {step > 0 && (
          <Button type="button" variant="outline" className="ibmt-tap" onClick={() => setStep(step - 1)}>
            {t('common.back')}
          </Button>
        )}
        {step < 3 && (
          <Button
            type="button"
            className="ibmt-tap bg-navy font-semibold text-primary-foreground hover:bg-navy-deep"
            onClick={() => setStep(step + 1)}
            disabled={!council || (step === 0 && !ownerName) || (step === 1 && uploads.length === 0)}
          >
            {t('common.continue')}
          </Button>
        )}
        {step === 3 && (
          <Button
            type="button"
            className="ibmt-tap gap-2 bg-navy font-semibold text-primary-foreground hover:bg-navy-deep"
            onClick={submit}
            disabled={busy || !consent.core}
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {busy ? t('otpConfirm.sending') : t('wizard.submit')}
          </Button>
        )}
      </div>
    </div>
  );
}