// CI: applies the local auth shim + every migration to a fresh in-memory Postgres (PGlite)
// and runs a few billing invariants. Exits non-zero on any SQL error.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";

const root = process.cwd();
const pg = await PGlite.create({ extensions: { vector } });
await pg.exec(readFileSync(path.join(root, "supabase/local/00_auth_shim.sql"), "utf8"));
const dir = path.join(root, "supabase/migrations");
for (const f of readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
  await pg.exec(readFileSync(path.join(dir, f), "utf8"));
  console.log("✓", f);
}

const one = async (sql, params = []) => (await pg.query(sql, params)).rows[0];
const t = await one("insert into public.tenants (name, slug, category, subscription_end) values ('CI Studio', 'ci-studio', 'wedding_studio', now()) returning id");
const act = await one("select public.activate_or_recharge_tenant_storage($1, 'initial_plan_activation', 5, 12000, 'upi_manual', 'ci-1', null, null, '6_months') as r", [t.id]);
if (act.r.duplicate !== false) throw new Error("activation failed");
const dup = await one("select public.activate_or_recharge_tenant_storage($1, 'storage_credit_recharge', 5, 2500, 'upi_manual', 'ci-1') as r", [t.id]);
if (dup.r.duplicate !== true) throw new Error("idempotency failed");
const tenant = await one("select storage_limit_bytes, status from public.tenants where id = $1", [t.id]);
if (Number(tenant.storage_limit_bytes) !== 50 * 1024 ** 3 || tenant.status !== "active") throw new Error("quota/status wrong");
console.log("✓ billing invariants");

// Storage buckets: plan / paid extra / bonus, renewals and upgrades.
const G = 1024 ** 3;
const apply = (ev, bytes, extra = {}) =>
  one(
    "select public.apply_billing_change($1, $2::public.ledger_event, $3::bigint, 0, null, null, null, null, $4::public.billing_cycle, $5, $6::bigint) as r",
    [t.id, ev, bytes, extra.cycle ?? null, extra.slab ?? null, extra.keep ?? null],
  );
const state = () => one("select plan_storage_bytes::float8 p, addon_storage_bytes::float8 a, bonus_storage_bytes::float8 b, storage_limit_bytes::float8 l, subscription_end e from public.tenants where id = $1", [t.id]);
const expect = (s, p, a, b, msg) => {
  if (s.p !== p * G || s.a !== a * G || s.b !== b * G || s.l !== Math.max(p + a + b, 0) * G) throw new Error(`${msg}: got plan ${s.p / G} extra ${s.a / G} bonus ${s.b / G} limit ${s.l / G}`);
};
expect(await state(), 50, 0, 0, "activation → plan bucket");
await apply("storage_credit_recharge", 100 * G);
await apply("admin_storage_adjustment", 20 * G);
expect(await state(), 50, 100, 20, "extra + bonus");
const before = await state();
await apply("plan_renewal", 50 * G, { cycle: "6_months", slab: "starter_6m", keep: 60 * G });
const renewed = await state();
expect(renewed, 50, 60, 20, "renewal replaces plan, keeps chosen extra");
if (new Date(renewed.e) <= new Date(before.e)) throw new Error("renewal must extend the end date");
await apply("plan_upgrade", 100 * G, { cycle: "12_months", slab: "studio_12m" });
const up = await state();
expect(up, 100, 60, 20, "upgrade swaps plan only");
if (new Date(up.e).getTime() !== new Date(renewed.e).getTime()) throw new Error("upgrade must keep the end date");
await apply("admin_storage_adjustment", -50 * G);
expect(await state(), 100, 30, 0, "remove takes bonus first, then extra");
await apply("plan_renewal", 100 * G, { cycle: "12_months", slab: "studio_12m", keep: 0 });
expect(await state(), 100, 0, 0, "renewal can drop extra storage");
// Hard cap: an upload past the limit is refused.
await pg.query("update public.tenants set storage_used_bytes = storage_limit_bytes - 1 where id = $1", [t.id]);
const ok = await one("select public.tenant_can_write($1) as w", [t.id]);
if (ok.w !== true) throw new Error("should still be writable just under the limit");
await pg.query("update public.tenants set storage_used_bytes = storage_limit_bytes where id = $1", [t.id]);
const full = await one("select public.tenant_can_write($1) as w", [t.id]);
if (full.w !== false) throw new Error("writes must stop at the limit");
console.log("✓ storage buckets, renewal, upgrade, hard cap");

// People clusters, merge, bursts.
const ev = await one("insert into public.live_events (tenant_id, title, event_slug, ftp_username, ftp_password_hash, ftp_password_encrypted) values ($1, 'CI', 'ci-ev', 'ev-ci', 'x', 'x') returning id", [t.id]);
const photo = async (n, at, phash, sharp) =>
  (await one(
    `insert into public.event_photos (tenant_id, event_id, file_hash, full_res_r2_key, full_res_url, full_res_bytes, thumb_r2_key, thumb_url, thumb_bytes, width, height, captured_at_original, phash, sharpness_score, camera_make_model)
     values ($1, $2, $3, 'k', 'u', 1, 'k', 'u', 1, 10, 10, $4, $5, $6, 'Cam') returning id`,
    [t.id, ev.id, String(n).padStart(64, "a"), at, phash, sharp],
  )).id;
const vec = (i, noise = 0) => `[${Array.from({ length: 512 }, (_, k) => (k === i ? 1 : 0) + (k === (i + 1) % 512 ? noise : 0)).join(",")}]`;
const p1 = await photo(1, "2026-12-05T10:00:00Z", 1, 50), p2 = await photo(2, "2026-12-05T10:00:01Z", 3, 80), p3 = await photo(3, "2026-12-05T12:00:00Z", -1, 10);
const face = (p, v) => one("select public.match_or_create_person_cluster($1, $2, $3, $4::vector, '{}'::jsonb, null, null) as r", [t.id, ev.id, p, v]);
const a = (await face(p1, vec(0))).r, b = (await face(p2, vec(0, 0.3))).r, c = (await face(p3, vec(5))).r;
if (!a.created || b.created || b.cluster_id !== a.cluster_id || !c.created) throw new Error("face matching wrong");
const pc = await one("select photo_count from public.person_clusters where id = $1", [a.cluster_id]);
if (pc.photo_count !== 2) throw new Error("photo_count wrong");
await one("select public.merge_person_clusters($1, $2, $3)", [c.cluster_id, a.cluster_id, t.id]);
const merged = await one("select count(*)::int n, max(photo_count) pc from public.person_clusters where event_id = $1", [ev.id]);
if (merged.n !== 1 || merged.pc !== 3) throw new Error("merge wrong");
// bursts: p1 & p2 are 1 s apart and look alike (hash 1 vs 3 = 1 bit); p2 is sharper → cover
await one("select public.assign_burst_group($1)", [p1]);
await one("select public.assign_burst_group($1)", [p2]);
await one("select public.assign_burst_group($1)", [p3]);
const bs = (await pg.query("select id, burst_group_id, is_burst_cover from public.event_photos where event_id = $1", [ev.id])).rows;
const g1 = bs.find((x) => x.id === p1), g2 = bs.find((x) => x.id === p2), g3 = bs.find((x) => x.id === p3);
if (!g1.burst_group_id || g1.burst_group_id !== g2.burst_group_id || g3.burst_group_id || g1.is_burst_cover || !g2.is_burst_cover) throw new Error("burst grouping wrong");
await pg.query("delete from public.event_photos where id = $1", [p2]);
const after = await one("select is_burst_cover, (select photo_count from public.person_clusters where event_id = $2) pc from public.event_photos where id = $1", [p1, ev.id]);
if (!after.is_burst_cover || after.pc !== 2) throw new Error("delete cleanup wrong");
console.log("✓ people clusters, merge, bursts, delete cleanup");

// Shared rate limiter: 3 allowed, 4th blocked, a new window starts over.
const hit = async (ms = 60_000) => (await one("select public.hit_rate_limit('t:1', 3, $1) as ok", [ms])).ok;
const hits = [await hit(), await hit(), await hit(), await hit()];
if (hits.join() !== "true,true,true,false") throw new Error(`rate limit wrong: ${hits}`);
await pg.query("update public.rate_limits set window_start = now() - interval '2 minutes' where key = 't:1'");
if (!(await hit())) throw new Error("rate limit window did not reset");
console.log("✓ shared rate limiter");
await pg.close();
