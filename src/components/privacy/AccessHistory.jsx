import { useT } from '@/i18n/I18nContext';
import SectionCard from '@/components/ibmt/SectionCard';
import Notice from '@/components/ibmt/Notice';
import { groupAccessHistory } from '@/lib/accessHistory';

const SHOWN_REFERENCES = 4;

/** Who opened my records, from which office, why, and which records. */
export default function AccessHistory({ rows = [] }) {
  const { tt, lang } = useT();
  const groups = groupAccessHistory(rows, lang);

  return (
    <SectionCard
      title={tt({ en: 'Who accessed my records', sw: 'Nani alifungua kumbukumbu zangu' })}
      description={tt({
        en: 'Every official view of your records is written here with its purpose.',
        sw: 'Kila mtazamo rasmi wa kumbukumbu zako huandikwa hapa pamoja na sababu.',
      })}
    >
      {groups.length === 0 ? (
        <Notice tone="neutral">{tt({ en: 'No one has opened your records yet.', sw: 'Hakuna aliyefungua kumbukumbu zako bado.' })}</Notice>
      ) : (
        <ul className="divide-y divide-border">
          {groups.map((group) => {
            const extra = group.references.length - SHOWN_REFERENCES;
            return (
              <li key={group.key} className="py-2 text-[12px] first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{group.office ? `${group.role} · ${group.office}` : group.role}</span>
                  <span className="ibmt-hint">
                    {group.latest ? new Date(group.latest).toLocaleString(lang === 'sw' ? 'sw-TZ' : 'en-GB') : ''}
                  </span>
                </div>
                <p className="text-muted-foreground">{group.purpose}</p>
                {group.references.length > 0 && (
                  <p className="ibmt-hint break-words">
                    {group.record} ({group.references.length}): <span className="ibmt-num">{group.references.slice(0, SHOWN_REFERENCES).join(', ')}</span>
                    {extra > 0 ? tt({ en: ` and ${extra} more`, sw: ` na ${extra} zaidi` }) : ''}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </SectionCard>
  );
}
