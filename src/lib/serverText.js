/**
 * Wording the server writes into simulation records in English: alert details,
 * worked-example names, fixed ledger notes and approval results. Stored rows
 * keep the English the server wrote; the screen shows it in the chosen
 * language. tests/server-text.test.mjs fails when the server gains a sentence
 * that is missing here.
 *
 * Text a person typed (a reversal reason, a correction note) is their own
 * content and is shown exactly as written.
 */
import { STATE_LABEL } from './money.js';

const FIXED = {
  // Alert details
  'Callback signature did not verify, so the callback was refused': 'Sahihi ya taarifa haikuthibitika, kwa hiyo taarifa ilikataliwa',
  'That provider reference is already attached to another payment': 'Namba hiyo ya mtoa huduma tayari imeunganishwa na malipo mengine',
  'The callback status and the separate status check disagree': 'Hali iliyo kwenye taarifa na ukaguzi tofauti wa hali havilingani',
  'The callback amount is not the amount this payment expects': 'Kiasi kilicho kwenye taarifa si kiasi kinachotarajiwa kwa malipo haya',
  'Another callback changed this payment first, so this one credited nothing': 'Taarifa nyingine ilibadilisha malipo haya kwanza, kwa hiyo hii haikuingiza chochote',
  'The ledger group did not balance, so nothing was written': 'Kundi la daftari halikuwa sawa, kwa hiyo hakuna kilichoandikwa',
  'Simulation settlement incomplete after callback. Review ledger and retry the same signed callback.': 'Majaribio: ulipaji haukukamilika baada ya taarifa. Kagua daftari kisha rudia taarifa ileile iliyosainiwa.',
  'Simulation: refund requires manual partner/council reconciliation; no automatic fee allocation': 'Majaribio: marejesho yanahitaji ulinganisho wa mkono na mshirika na halmashauri; ada hazigawanywi kiotomatiki',
  'Simulation: invoice blocked by reconciliation': 'Majaribio: ankara imezuiwa na ulinganisho',
  'Simulation: recovery exceptions do not match the ledger receivable': 'Majaribio: kesi za kurejesha fedha hazilingani na kiasi kinachodaiwa kwenye daftari',
  'Simulation: council three-way reconciliation difference': 'Majaribio: tofauti katika ulinganisho wa pande tatu wa halmashauri',
  'Simulation: landlord share held because the property has no eligible payout account or consent was withdrawn after the payment started':
    'Majaribio: sehemu ya mwenye nyumba imezuiliwa kwa sababu nyumba haina akaunti halali ya malipo, au ridhaa iliondolewa baada ya malipo kuanza',
  'Simulation: landlord share held because it is above the mobile-money limit; it is released when a bank account is approved':
    'Majaribio: sehemu ya mwenye nyumba imezuiliwa kwa sababu inazidi kikomo cha pesa kwa simu; itatolewa akaunti ya benki ikiidhinishwa',
  'Simulation: this payment succeeded but has no ledger entries yet; a repeat of the partner success message completes it':
    'Majaribio: malipo haya yamefanikiwa lakini leja bado haijaandikwa; ujumbe wa mshirika wa kufanikiwa ukirudiwa unayakamilisha',
  // Ledger notes
  'Payment reversed after the landlord share was paid out; not recovered': 'Malipo yalirudishwa baada ya sehemu ya mwenye nyumba kulipwa; haijarejeshwa',
  // Worked examples
  'New tenancy: 500,000 x 6': 'Upangaji mpya: 500,000 x 6',
  'Renewal: commission is zero': 'Kuhuisha: kamisheni ni sifuri',
  'Stage 3 off: tax zero and no tax line': 'Hatua 3 imezimwa: kodi ni sifuri na hakuna mstari wa kodi',
  'Stage 1: no split, no service fee': 'Hatua 1: hakuna mgawanyo, hakuna ada ya huduma',
  'Rounding remainder goes to the landlord': 'Salio la kuzungusha linaenda kwa mwenye nyumba',
  'Debits equal credits on a settled payment': 'Debiti ni sawa na krediti kwenye malipo yaliyolipwa',
  'Deposit is added on the first payment only': 'Amana huongezwa kwenye malipo ya kwanza pekee',
  'State machine refuses an illegal transition': 'Mashine ya hali inakataa mabadiliko yasiyoruhusiwa',
  'A refund cannot exceed the amount paid': 'Marejesho hayawezi kuzidi kiasi kilicholipwa',
  'Phones and IDs are masked for logs': 'Namba za simu na vitambulisho hufichwa kwenye kumbukumbu',
  'A valid signature verifies': 'Sahihi halali inathibitika',
  'A tampered amount fails': 'Kiasi kilichobadilishwa kinakataliwa',
  'Another key fails': 'Ufunguo mwingine unakataliwa',
};

const state = (name) => STATE_LABEL[name]?.sw || name;

const PATTERNS = [
  [/^Refused a move from (\w+) to (\w+)$/, (from, to) => `Imekataa kubadilisha hali kutoka "${state(from)}" kwenda "${state(to)}"`],
];

export const SERVER_SENTENCES = Object.keys(FIXED);

/** The server's English sentence in the screen language; unknown text is shown unchanged. */
export function serverText(text, lang) {
  if (lang !== 'sw' || typeof text !== 'string') return text;
  if (FIXED[text]) return FIXED[text];
  for (const [pattern, render] of PATTERNS) {
    const match = text.match(pattern);
    if (match) return render(...match.slice(1));
  }
  return text;
}

export const APPROVAL_ACTION = {
  reverse: { en: 'Reversal', sw: 'Kurudisha malipo' },
  refund: { en: 'Refund', sw: 'Marejesho' },
};

export const APPROVAL_STATUS = {
  pending: { en: 'Waiting', sw: 'Inasubiri' },
  approved: { en: 'Approved', sw: 'Imeidhinishwa' },
  executed: { en: 'Executed', sw: 'Imetekelezwa' },
  rejected: { en: 'Rejected', sw: 'Imekataliwa' },
  failed: { en: 'Failed', sw: 'Imeshindikana' },
};

const RESULT_LABEL = {
  reversed_entries: { en: 'Ledger lines reversed', sw: 'Mistari ya daftari iliyorudishwa' },
  refunded: { en: 'Refunded', sw: 'Kiasi kilichorejeshwa' },
  refunded_total: { en: 'Refunded in total', sw: 'Jumla iliyorejeshwa' },
  fully_refunded: { en: 'Fully refunded', sw: 'Imerejeshwa yote' },
};

/** An executed request's result as readable lines, instead of raw JSON. */
export function resultLines(result, tt) {
  return Object.entries(result || {}).map(([key, value]) => {
    const label = RESULT_LABEL[key] ? tt(RESULT_LABEL[key]) : key;
    const shown = typeof value === 'boolean' ? tt(value ? { en: 'yes', sw: 'ndiyo' } : { en: 'no', sw: 'hapana' }) : typeof value === 'number' ? value.toLocaleString('en-US') : String(value);
    return `${label}: ${shown}`;
  });
}
