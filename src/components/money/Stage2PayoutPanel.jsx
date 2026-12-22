import { useEffect, useState } from "react";
import { callFn, errorText } from "@/lib/r4";
import { formatDateTime } from "@/lib/format";
import { useT } from "@/i18n/I18nContext";

import SectionCard from "@/components/ibmt/SectionCard";
import Field from "@/components/ibmt/Field";
import { Button } from "@/components/ui/button";
import OwnerRoster from "@/components/money/OwnerRoster";

export default function Stage2PayoutPanel() {
  const { t, lang } = useT();
  const [legacyUnits, setLegacyUnits] = useState([]),
    [legacyName, setLegacyName] = useState(""),
    [unlinked, setUnlinked] = useState(null);
  const [properties, setProperties] = useState([]),
    [id, setId] = useState(""),
    [data, setData] = useState(null);
  const [form, setForm] = useState({
    account_type: "mobile_money",
    provider: "",
    account_number: "",
    account_name: "",
    consent: false,
  });
  const [error, setError] = useState(null),
    [busy, setBusy] = useState(false),
    [done, setDone] = useState(""),
    [otp, setOtp] = useState(null),
    [code, setCode] = useState(""),
    [admin, setAdmin] = useState(false),
    [reviewNote, setReviewNote] = useState(""),
    [confirmWithdraw, setConfirmWithdraw] = useState(false);
  useEffect(() => {
    callFn("stage2Payout", { action: "properties" })
      .then((p) => {
        setProperties(p.properties);
        setAdmin(p.admin);
        if (p.admin) loadUnlinked();
      })
      .catch((err) => setError({ err }));
  }, []);
  // A reviewer picks verified units from a list, never by typing record ids.
  async function loadUnlinked() {
    try {
      const response = await callFn("stage2Payout", { action: "unlinkedUnits" });
      setUnlinked(response.units || []);
    } catch (err) {
      setError({ err });
    }
  }
  const chosenUnits = (unlinked || []).filter((u) => legacyUnits.includes(u.id));
  // Grouping needs one landlord and one place; units that do not match the
  // first ticked unit cannot be ticked with it.
  const fitsChoice = (unit) =>
    !chosenUnits.length ||
    (unit.landlord_id === chosenUnits[0].landlord_id &&
      unit.council_id === chosenUnits[0].council_id &&
      unit.district === chosenUnits[0].district &&
      unit.ward === chosenUnits[0].ward);
  async function load(propertyId) {
    setData(
      await callFn("stage2Payout", { action: "read", property_id: propertyId }),
    );
  }
  useEffect(() => {
    setData(null);
    setOtp(null);
    setDone("");
    if (id) load(id).catch((err) => setError({ err }));
  }, [id]);
  // A tick covers one property and the wording as it was read: changing either
  // asks again.
  useEffect(() => {
    setForm((current) => ({ ...current, consent: false }));
  }, [id, lang]);
  async function run(action, extra = {}) {
    setBusy(true);
    setError(null);
    setDone("");
    try {
      const result = await callFn("stage2Payout", {
        action,
        property_id: id,
        ...extra,
      });
      if (action === "requestOtp") setOtp({ ...result, id: extra.id });
      if (action === "approve") {
        setOtp(null);
        setCode("");
      }
      if (action === "nominate" || action === "approve") setForm((current) => ({ ...current, consent: false }));
      await load(id);
      if (action === "nominate") setDone(t("payout.doneNominated"));
      if (action === "approve") setDone(t("payout.doneApproved"));
      if (action === "releaseHeld") setDone(t("payout.doneReleased", { count: result.released }));
      if (action === "verifyOwners") setDone(t("payout.doneRoster"));
      if (action === "reviewName") {
        setReviewNote("");
        setDone(t("payout.doneReviewed"));
      }
    } catch (err) {
      setError({ err });
    } finally {
      setBusy(false);
    }
  }
  const disclosure = data?.withdrawal_disclosure?.[lang] || [];
  const wording = data?.consent_disclosure;
  const agreement = { consent: form.consent, consent_language: lang, consent_text_version: wording?.version };
  return (
    <SectionCard
      title={t("payout.title")}
      description={t("payout.description")}
    >
      <p>{t("payout.stage2Rule")}</p>
      <label className="block py-3">
        {t("payout.property")}{" "}
        <select
          className="min-h-11 w-full max-w-full min-w-0 truncate border p-2"
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          <option value="">{t("payout.select")}</option>
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.property_ref}
            </option>
          ))}
        </select>
      </label>
      {admin && (
        <div className="space-y-2 border p-3">
          <Field
            label={t("payout.legacyName")}
            value={legacyName}
            onChange={(e) => setLegacyName(e.target.value)}
          />
          <fieldset className="min-w-0 space-y-1">
            <legend className="text-[13px] font-semibold">{t("payout.unlinkedTitle")}</legend>
            <p className="text-[12px] text-muted-foreground">{t("payout.unlinkedHint")}</p>
            {unlinked === null && (
              <Button className="h-auto min-h-10 whitespace-normal" type="button" variant="outline" onClick={loadUnlinked}>
                {t("payout.unlinkedLoad")}
              </Button>
            )}
            {unlinked && !unlinked.length && <p className="text-[12px]">{t("payout.unlinkedEmpty")}</p>}
            {(unlinked || []).map((unit) => (
              <label key={unit.id} className="flex min-h-11 items-start gap-2 py-1 text-[13px]">
                <input
                  type="checkbox"
                  className="mt-1 h-4 w-4 shrink-0"
                  checked={legacyUnits.includes(unit.id)}
                  disabled={!legacyUnits.includes(unit.id) && !fitsChoice(unit)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setLegacyUnits((prior) => (checked ? [...prior, unit.id] : prior.filter((x) => x !== unit.id)));
                  }}
                />
                <span className="min-w-0 break-words">
                  <span className="ibmt-num font-medium">{unit.unit_ref}</span>
                  {" · "}
                  {unit.ward} · {unit.mtaa}
                  {unit.owner ? ` · ${unit.owner}` : ""}
                </span>
              </label>
            ))}
          </fieldset>
          <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left"
            disabled={busy || !legacyUnits.length || !legacyName.trim()}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await callFn("stage2Payout", {
                  action: "prepareProperty",
                  name: legacyName,
                  unit_ids: legacyUnits,
                });
                const response = await callFn("stage2Payout", {
                  action: "properties",
                });
                setProperties(response.properties);
                setLegacyUnits([]);
                setLegacyName("");
                await loadUnlinked();
              } catch (err) {
                setError({ err });
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("payout.linkUnits")}
          </Button>
        </div>
      )}
      {data && (
        <div className="space-y-4">
          {admin && (
            <OwnerRoster
              key={id}
              propertyId={id}
              initial={data.reviewer_owners || []}
              busy={busy}
              onVerify={(owners) => run("verifyOwners", { owners })}
            />
          )}
          {!data.roster_id && (
            <p>{t("payout.rosterFirst")}</p>
          )}
          <label>
            {t("payout.type")}{" "}
            <select
              value={form.account_type}
              onChange={(e) =>
                setForm({ ...form, account_type: e.target.value })
              }
            >
              <option value="mobile_money">{t("payout.mobileMoney")}</option>
              <option value="bank">{t("payout.bank")}</option>
            </select>
          </label>
          {[
            ["provider", "payout.provider"],
            ["account_number", "payout.accountNumber"],
            ["account_name", "payout.accountName"],
          ].map(([key, label]) => (
            <Field
              key={key}
              label={t(label)}
              value={form[key]}
              onChange={(e) => setForm({ ...form, [key]: e.target.value })}
            />
          ))}
          {form.account_type === "mobile_money" && (
            <p role="note" className="text-[13px] text-muted-foreground">
              {data.mobile_wallet_limit > 0
                ? t("payout.walletLimitNote", { limit: data.mobile_wallet_limit.toLocaleString("en-US") })
                : t("payout.walletNoLimitNote")}
            </p>
          )}
          <div className="border p-3 space-y-2 text-[13px]">
            <p className="font-semibold">{t("payout.consentTitle")}</p>
            <ul className="list-disc pl-5 space-y-1">
              {(wording?.[lang] || []).map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            <p className="text-muted-foreground">{t("payout.consentVersion", { version: wording?.version || "" })}</p>
          </div>
          <label className="flex gap-3 py-2">
            <input
              type="checkbox"
              checked={form.consent}
              onChange={(e) => setForm({ ...form, consent: e.target.checked })}
            />
            {t("payout.consent")}
          </label>
          <div className="flex flex-wrap gap-3">
            <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left"
              disabled={busy || !data.roster_id || !form.consent}
              onClick={() => run("nominate", { ...form, ...agreement })}
            >
              {t("payout.nominate")}
            </Button>
            <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left"
              variant="outline"
              disabled={busy || !data.roster_id || (data.consent_state !== "given" && !data.consent_renewing)}
              onClick={() => setConfirmWithdraw(true)}
            >
              {t("payout.withdraw")}
            </Button>
          </div>
          <p className="text-[13px]">
            {data.consent_state === "given"
              ? t("payout.consentGiven")
              : data.consent_renewing
                ? t("payout.consentRenewing")
                : data.consent_state === "withdrawn"
                  ? t("payout.consentWithdrawn")
                  : t("payout.consentNotGiven")}
          </p>
          {confirmWithdraw && data.withdrawal_disclosure && (
            <div role="alertdialog" className="border border-destructive p-3 space-y-2 text-[13px]">
              <p className="font-semibold">{t("payout.beforeWithdraw")}</p>
              <ul className="list-disc pl-5 space-y-1">
                {disclosure.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
              <div className="flex flex-wrap gap-3">
                <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left"
                  variant="destructive"
                  disabled={busy}
                  onClick={async () => {
                    await run("withdraw", { acknowledged: true, language: lang });
                    setConfirmWithdraw(false);
                  }}
                >
                  {t("payout.withdrawYes")}
                </Button>
                <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left" variant="outline" disabled={busy} onClick={() => setConfirmWithdraw(false)}>
                  {t("common.cancel")}
                </Button>
              </div>
            </div>
          )}
          <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left" disabled={busy} onClick={() => run("releaseHeld")}>
            {t("payout.release")}
          </Button>
          {data.records.map((r) => (
            <div className="border p-3 space-y-2" key={r.id}>
              <p>
                {r.provider} · {r.account_number} · {r.account_name}
              </p>
              <p>
                {t(`payout.nameCheck.${r.name_check}`)} ·{" "}
                {r.effective ? t("payout.effective") : t("payout.pending")}
              </p>
              <p>
                {t("payout.approvals", { done: r.approvals.length, total: data.owners.length })}
              </p>
              {/* Only while there is a wait: a first account has none, and its end time is just the approval time. */}
              {r.cooling_off_ends_at && Date.parse(r.cooling_off_ends_at) > Date.now() && (
                <p>{t("payout.coolingOffEnds", { when: formatDateTime(r.cooling_off_ends_at, lang) })}</p>
              )}
              {!r.effective && r.name_check === "mismatch" && r.approvals.length >= data.owners.length && (
                <p>{t("payout.mismatchBlocks")}</p>
              )}
              {admin && r.name_check === "mismatch" && (
                <div>
                  <Field
                    label={t("payout.reviewReason")}
                    value={reviewNote}
                    onChange={(e) => setReviewNote(e.target.value)}
                  />
                  <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left"
                    disabled={busy}
                    onClick={() =>
                      run("reviewName", { id: r.id, note: reviewNote })
                    }
                  >
                    {t("payout.acceptAfterReview")}
                  </Button>
                </div>
              )}
              {!r.open ? (
                <p>{t("payout.endedByWithdrawal")}</p>
              ) : r.i_approved ? (
                <p>{t("payout.youApproved")}</p>
              ) : !data.i_am_owner ? null : (
              <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left"
                disabled={busy}
                onClick={() => run("requestOtp", { id: r.id })}
              >
                {t("payout.requestOtp")}
              </Button>
              )}
              {otp?.id === r.id && (
                <div>
                  <p>
                    {t("payout.simulatedCode", { code: otp.simulation_code, to: otp.to })}
                  </p>
                  <Field
                    label={t("payout.code")}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                  {!r.i_nominated && (
                    <label className="flex gap-3 py-2">
                      <input
                        type="checkbox"
                        checked={form.consent}
                        onChange={(e) => setForm({ ...form, consent: e.target.checked })}
                      />
                      {t("payout.consent")}
                    </label>
                  )}
                  <Button className="h-auto min-h-10 max-w-full whitespace-normal text-left"
                    disabled={busy || (!r.i_nominated && !form.consent)}
                    onClick={() =>
                      run("approve", {
                        ...(r.i_nominated ? {} : agreement),
                        id: r.id,
                        challenge_id: otp.challenge_id,
                        code,
                      })
                    }
                  >
                    {t("common.approve")}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      {error && <p role="alert">{errorText(error)}</p>}
      {done && <p role="status" className="sticky bottom-2 border bg-background p-3 text-[13px] font-medium">{done}</p>}
    </SectionCard>
  );
}
