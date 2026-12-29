// The whole deployment: one Fly machine with a disk, and Cloudflare in front. See docs/deployment.md.
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Fly from "@alchemy.run/fly";
import { purgeCache } from "@distilled.cloud/cloudflare/cache";
import * as Alchemy from "alchemy";
import * as Output from "alchemy/Output";
import { Random } from "alchemy/Random";
import { Stack } from "alchemy/Stack";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

const ZONE = "ericc.ch";
const HOST = `mcmaster.${ZONE}`;
const PORT = 3000;

/** Empties the CDN for this host only. Runs when its input changes, so `code` makes that every new server. */
const PurgeCdn = Alchemy.Action(
  "PurgeCdn",
  Effect.fn(function* ({ zoneId, host }: { zoneId: string; host: string; code: string }) {
    yield* purgeCache({ zoneId, hosts: [host] });
  }),
);

export default Alchemy.Stack(
  "mcdonnell",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Fly.providers()),
    state: Cloudflare.state(),
  },
  Effect.gen(function* () {
    const stack = yield* Stack;
    if (stack.stage !== "prod") {
      return yield* Effect.die(
        new Error(`There is only one site; got stage "${stack.stage}". Pass --stage prod.`),
      );
    }

    // Read only: other projects share this zone.
    const zone = Cloudflare.Zone.Zone.lookup({ name: ZONE });

    // Cloudflare adds this key to every request and the server refuses requests without it, so nobody
    // can skip the cache through the fly.dev address.
    const originKey = yield* Random("OriginKey");

    const app = yield* Fly.App("App", { name: "mcdonnell" });
    const ipv4 = yield* Fly.IpAssignment("Ipv4", { app, type: "shared_v4" });
    const ipv6 = yield* Fly.IpAssignment("Ipv6", { app, type: "v6" });

    const server = yield* Fly.Service("Server", {
      app,
      context: ".",
      // Fly's remote builders are slow and drop builds. Building here also keeps the layers.
      build: { remote: false },
      region: "iad",
      guest: { cpuKind: "shared", cpus: 1, memoryMb: 256 },
      port: PORT,
      env: { SITE_ORIGIN: `https://${HOST}`, ORIGIN_KEY: originKey.text },
      services: [
        {
          protocol: "tcp",
          internalPort: PORT,
          ports: [
            { port: 80, handlers: ["http"], forceHttps: true },
            { port: 443, handlers: ["tls", "http"] },
          ],
          // Sleep when idle, and wake on the next request that Cloudflare cannot answer from its cache.
          autostop: "suspend",
          autostart: true,
          minMachinesRunning: 0,
          checks: [
            {
              type: "http",
              port: PORT,
              method: "GET",
              path: "/api/health",
              interval: "30s",
              timeout: "5s",
              gracePeriod: "30s",
            },
          ],
        },
      ],
    });
    yield* server.bind`Data`({ mounts: [{ path: "/data", sizeGb: 1, name: "mcdonnell_data" }] });

    const certificate = yield* Fly.Certificate("Certificate", { app, hostname: HOST });
    const dns = certificate.dnsRequirements;

    yield* Cloudflare.DNS.Record("A", {
      zoneId: zone.zoneId,
      name: HOST,
      type: "A",
      content: ipv4.ip,
      proxied: true,
    });
    yield* Cloudflare.DNS.Record("Aaaa", {
      zoneId: zone.zoneId,
      name: HOST,
      type: "AAAA",
      content: ipv6.ip,
      proxied: true,
    });
    // Behind the proxy Fly cannot see its own addresses, so it checks these two records instead.
    yield* Cloudflare.DNS.Record("Ownership", {
      zoneId: zone.zoneId,
      name: `_fly-ownership.${HOST}`,
      type: "TXT",
      content: Output.map(dns, (d) => required(d?.ownership?.appValue, "ownership value")),
    });
    yield* Cloudflare.DNS.Record("AcmeChallenge", {
      zoneId: zone.zoneId,
      name: `_acme-challenge.${HOST}`,
      type: "CNAME",
      content: Output.map(dns, (d) => required(d?.acmeChallenge?.target, "ACME challenge target")),
      proxied: false,
    });

    // Each of these owns its whole phase in the zone. No other project uses these two phases.
    yield* Cloudflare.Ruleset.Ruleset("OriginKeyHeader", {
      zone,
      phase: "http_request_late_transform",
      rules: [
        {
          description: `Origin key for ${HOST}`,
          expression: `http.host eq "${HOST}"`,
          action: "rewrite",
          actionParameters: {
            headers: { "X-Origin-Key": { operation: "set", value: Output.map(originKey.text, Redacted.value) } },
          },
        },
      ],
    });
    // Cloudflare does not cache HTML, JSON or STL files unless a rule says so. The server's
    // Cache-Control header decides what is cached and for how long.
    yield* Cloudflare.Ruleset.Ruleset("Cache", {
      zone,
      phase: "http_request_cache_settings",
      rules: [
        {
          description: `Follow Cache-Control on ${HOST}`,
          expression: `http.host eq "${HOST}"`,
          action: "set_cache_settings",
          actionParameters: {
            cache: true,
            edgeTtl: { mode: "bypass_by_default" },
            browserTtl: { mode: "respect_origin" },
          },
        },
      ],
    });

    yield* PurgeCdn({ zoneId: zone.zoneId, host: HOST, code: server.code.hash });

    return { url: `https://${HOST}`, origin: app.url };
  }),
);

function required(value: string | undefined, what: string): string {
  if (value === undefined) throw new Error(`Fly returned no ${what} for ${HOST}`);
  return value;
}
