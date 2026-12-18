// Minimal client for EDUcore's public REST API (https://ed-core.org/standards/v1).
// Every call is logged to the trace; answers are cached per manifest so reruns do not
// spend the API's rate limit (60 requests a minute per address).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export class EducoreClient {
  constructor({ base = "https://ed-core.org/standards/v1", cacheDir, offline = false, log = () => {} } = {}) {
    this.base = base.replace(/\/$/, "");
    this.cacheDir = cacheDir;
    this.offline = offline;
    this.log = log;
    this.calls = [];
    this.manifest = null;
  }

  cachePath(url) {
    if (!this.cacheDir || !this.manifest) return null;
    const key = crypto.createHash("sha256").update(url).digest("hex").slice(0, 24);
    return path.join(this.cacheDir, this.manifest.label, `${key}.json`);
  }

  async get(route, params = {}, { cache = true } = {}) {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined)).toString();
    const url = `${this.base}/${route}${qs ? "?" + qs : ""}`;
    const cp = cache ? this.cachePath(url) : null;
    if (cp && fs.existsSync(cp)) {
      const body = JSON.parse(fs.readFileSync(cp, "utf8"));
      this.calls.push({ url, status: "cache", ms: 0 });
      return { body, fromCache: true, url };
    }
    if (this.offline) throw new Error(`offline and not cached: ${url}`);
    for (let attempt = 1; ; attempt++) {
      const t0 = Date.now();
      const res = await fetch(url, { headers: { accept: "application/json", "user-agent": "educore-translate/1.0" } });
      const ms = Date.now() - t0;
      if (res.status === 429 || res.status === 503) {
        const wait = Number(res.headers.get("retry-after") || 5) * 1000;
        this.calls.push({ url, status: res.status, ms, retryInMs: wait });
        this.log(`      ${res.status} from EDUcore, waiting ${wait / 1000}s (attempt ${attempt})`);
        if (attempt >= 5) throw new Error(`EDUcore kept refusing ${url}`);
        await new Promise((r) => setTimeout(r, wait));
        continue;
      }
      const body = await res.json().catch(() => ({}));
      this.calls.push({ url, status: res.status, ms });
      if (!res.ok) return { body, status: res.status, url, error: body?.answer?.reason ?? `HTTP ${res.status}` };
      if (cp) {
        fs.mkdirSync(path.dirname(cp), { recursive: true });
        fs.writeFileSync(cp, JSON.stringify(body));
      }
      return { body, fromCache: false, url, ms };
    }
  }

  // Always live: which graph and manifest are answering right now.
  async standards() {
    const r = await this.get("standards", {}, { cache: false });
    const a = r.body.answeredFrom;
    this.manifest = { label: a.manifestLabel, refId: a.manifestRefId, uri: a.manifest, graph: a.graphName, builtAt: a.builtAt };
    return { ...r, list: r.body.answer.standards };
  }

  async element(stableId, standard, rowDetail) {
    return this.get("element", { stableId, standard, rowDetail });
  }
}
