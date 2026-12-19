import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { serverText, SERVER_SENTENCES, resultLines } from "../src/lib/serverText.js";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sources = [
  ...readdirSync(new URL("../base44/functions/", import.meta.url)).map((name) => `base44/functions/${name}/entry.ts`),
  ...readdirSync(new URL("../base44/shared/", import.meta.url)).filter((name) => name.endsWith(".ts")).map((name) => `base44/shared/${name}`),
].map(read);

/** English sentences the server stores and the simulation page shows. */
function serverSentences() {
  const found = new Set();
  const literal = String.raw`(?:'([^'\n]+)'|"([^"\n]+)"|\x60([^\x60\n]+)\x60)`;
  const add = (m) => found.add(m[1] || m[2] || m[3]);
  for (const source of sources) {
    // Alert details, ledger notes and worked-example names.
    for (const field of ["detail", "name"]) {
      for (const m of source.matchAll(new RegExp(String.raw`\b${field}:\s*\n?\s*` + literal, "g"))) add(m);
    }
    for (const m of source.matchAll(new RegExp(String.raw`entities\.LedgerEntry[\s\S]{0,600}?\breason:\s*` + literal, "g"))) add(m);
  }
  for (const m of read("base44/shared/stage2Settlement.ts").matchAll(/reason:\s*"([^"\n]+)"/g)) found.add(m[1]);
  // Keep only sentences shown on the simulation page (alerts, ledger, worked examples).
  return [...found].filter((text) => /\s/.test(text) && !/^Mock partner|^SIMULATION|^IBMT/.test(text) && sentenceShown(text));
}
const shown = new Set([
  ...[...read("base44/shared/r7.ts").matchAll(/name: '([^']+)'/g)].map((m) => m[1]),
  ...[...read("base44/functions/simPayment/entry.ts").matchAll(/name: '([^']+)'/g)].map((m) => m[1]),
]);
function sentenceShown(text) {
  return shown.has(text) || sources.some((s) => s.includes(`detail: '${text}'`) || s.includes(`detail: "${text}"`) || s.includes(`detail:'${text}'`) || s.includes(`detail:\n        "${text}"`) || s.includes(`reason: "${text}"`) || s.includes(`detail: \`${text}\``));
}

// Found on the admin simulation page in Swahili (2026-12-16): alert details,
// worked-example names and approval results were still in English.
test("every sentence the server writes for the simulation page has a Swahili version", () => {
  const sentences = serverSentences();
  assert.ok(sentences.length >= 25, `found ${sentences.length}`);
  const missing = sentences.filter((text) => serverText(text.replace(/\$\{[^}]+\}/g, "pending"), "sw") === text.replace(/\$\{[^}]+\}/g, "pending"));
  assert.deepEqual(missing, []);
});

test("English stays English, unknown text and typed reasons are shown unchanged", () => {
  for (const text of SERVER_SENTENCES) assert.equal(serverText(text, "en"), text);
  assert.equal(serverText("Tenant asked for the March rent back", "sw"), "Tenant asked for the March rent back");
  assert.equal(serverText(null, "sw"), null);
  assert.equal(serverText("Refused a move from succeeded to failed", "sw"), 'Imekataa kubadilisha hali kutoka "Imefanikiwa" kwenda "Imeshindikana"');
});

test("an executed result reads as labelled values, never raw JSON", () => {
  const sw = (pair) => pair.sw;
  assert.deepEqual(resultLines({ reversed_entries: 6 }, sw), ["Mistari ya daftari iliyorudishwa: 6"]);
  assert.deepEqual(resultLines({ refunded: 50000, fully_refunded: false }, sw), ["Kiasi kilichorejeshwa: 50,000", "Imerejeshwa yote: hapana"]);
  const panel = read("src/components/money/ApprovalPanel.jsx");
  assert.doesNotMatch(panel, /JSON\.stringify\(request\.result\)/);
  assert.doesNotMatch(panel, /\{request\.(status|action)\}/);
});

test("the simulation page passes server sentences through the translation", () => {
  assert.match(read("src/components/sim/AlertQueue.jsx"), /serverText\(alert\.detail, lang\)/);
  assert.match(read("src/components/sim/TestPanel.jsx"), /serverText\(row\.name, lang\)/);
  assert.match(read("src/components/sim/LedgerPanel.jsx"), /serverText\(entry\.reason, lang\)/);
});
