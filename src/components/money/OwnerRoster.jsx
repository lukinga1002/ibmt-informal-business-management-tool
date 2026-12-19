import { useState } from "react";
import { callFn, errorText } from "@/lib/r4";
import { useT } from "@/i18n/I18nContext";
import Field from "@/components/ibmt/Field";
import { Button } from "@/components/ui/button";

/**
 * The reviewer's owner list. It starts from the owners already verified, or the
 * registered landlord, and co-owners are added by the exact email of their
 * account. Phones are always typed from the documents, never copied from a
 * profile: the approval codes go to them.
 */
export default function OwnerRoster({ propertyId, initial, busy, onVerify }) {
  const { t } = useT();
  const [owners, setOwners] = useState(() => initial.map((owner) => ({ ...owner, contact_phone: "" })));
  const [email, setEmail] = useState("");
  const [finding, setFinding] = useState(false);
  const [error, setError] = useState(null);
  const nameOf = (owner) => owner.name || owner.email || t("payout.ownerUnnamed");

  const add = async () => {
    setFinding(true);
    setError(null);
    try {
      const { owner } = await callFn("stage2Payout", { action: "findOwner", property_id: propertyId, email });
      setOwners((list) =>
        list.some((row) => row.owner_id === owner.owner_id) ? list : [...list, { ...owner, contact_phone: "" }],
      );
      setEmail("");
    } catch (err) {
      setError({ err });
    } finally {
      setFinding(false);
    }
  };

  return (
    <div className="space-y-3 border p-3">
      <p className="font-semibold">{t("payout.rosterTitle")}</p>
      <p className="text-[13px]">{t("payout.rosterBody")}</p>
      {owners.map((owner, index) => (
        <div key={owner.owner_id} className="flex flex-wrap items-end gap-3">
          <Field
            className="min-w-0 flex-1 basis-56"
            label={t("payout.ownerPhone", { name: nameOf(owner) })}
            hint={owner.name ? owner.email : undefined}
            inputMode="tel"
            autoComplete="off"
            value={owner.contact_phone}
            onChange={(e) =>
              setOwners((list) =>
                list.map((row, i) => (i === index ? { ...row, contact_phone: e.target.value.trim() } : row)),
              )
            }
          />
          {index > 0 && (
            <Button type="button" variant="outline" onClick={() => setOwners((list) => list.filter((_, i) => i !== index))}>
              {t("payout.removeOwner")}
            </Button>
          )}
        </div>
      ))}
      <div className="flex flex-wrap items-end gap-3">
        <Field
          className="min-w-0 flex-1 basis-56"
          label={t("payout.ownerEmail")}
          type="email"
          autoComplete="off"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button type="button" variant="outline" disabled={finding || !email.trim()} onClick={add}>
          {t("payout.findOwner")}
        </Button>
      </div>
      {error && <p role="alert" className="text-[12px] font-medium text-destructive">{errorText(error)}</p>}
      <Button
        type="button"
        className="h-auto min-h-10 max-w-full whitespace-normal text-left"
        disabled={busy || !owners.length || owners.some((owner) => !owner.contact_phone)}
        onClick={() => onVerify(owners.map(({ owner_id, contact_phone }) => ({ owner_id, contact_phone })))}
      >
        {t("payout.verifyRoster")}
      </Button>
    </div>
  );
}
