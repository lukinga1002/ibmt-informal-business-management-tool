import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const app = read("src/App.jsx");

// Found on 2026-12-18 at phone width: /rent/join and the tenant join link had
// no top bar, so a visitor could not change language there.
test("every public IBMT screen offers the SW/EN switch", () => {
  const block = app.slice(app.indexOf("{/* Public screens */}"), app.indexOf("{/* Authentication */}"));
  const routes = [...block.matchAll(/path="([^"]+)" element=\{(<[^\n]+)\} \/>/g)];
  assert.ok(routes.length >= 10, `found ${routes.length}`);
  const missing = routes.filter(([, , element]) => {
    if (element.includes("<PublicFrame>")) return false;
    const name = element.match(/^<(\w+)/)[1];
    const from = app.match(new RegExp(`import ${name} from '@/([^']+)'`))[1];
    const file = [`src/${from}.jsx`, `src/${from}/index.jsx`].find((f) => existsSync(new URL(`../${f}`, import.meta.url)));
    return !/TopBar|LanguageSwitch/.test(read(file));
  }).map(([, path]) => path);
  assert.deepEqual(missing, []);
});
