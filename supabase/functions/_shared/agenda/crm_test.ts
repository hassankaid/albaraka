// Déplacement d'un rendez-vous côté CRM (07/12/2026) : le même call suit le RDV.
// Fausse base en mémoire : aucun appel réseau.
import { assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { suiteCrm, type RdvCrm } from "./crm.ts";
import type { Evenement, Hote } from "./disponibilites.ts";

type Ligne = Record<string, unknown>;

function fausseBase(tables: Record<string, Ligne[]>) {
  let n = 0;
  const from = (table: string) => {
    const lignes = (tables[table] ??= []);
    const filtres: ((l: Ligne) => boolean)[] = [];
    let op: "select" | "update" | "insert" = "select";
    let valeurs: Ligne | null = null;
    let tri: string | null = null;
    let desc = false;
    let max = Infinity;
    const b: Record<string, unknown> = {};
    const exec = () => {
      if (op === "insert") {
        const l = { id: `id${++n}`, ...valeurs };
        lignes.push(l);
        return [l];
      }
      let r = lignes.filter((l) => filtres.every((f) => f(l)));
      if (op === "update") r.forEach((l) => Object.assign(l, valeurs));
      if (tri) r = [...r].sort((a, c) => (String(a[tri!]) < String(c[tri!]) ? -1 : 1) * (desc ? -1 : 1));
      return r.slice(0, max).map((l) => ({ ...l })); // copies, comme la vraie base
    };
    Object.assign(b, {
      select: () => b,
      eq: (k: string, v: unknown) => (filtres.push((l) => l[k] === v), b),
      neq: (k: string, v: unknown) => (filtres.push((l) => l[k] !== v), b),
      is: (k: string, v: unknown) => (filtres.push((l) => (l[k] ?? null) === v), b),
      not: () => b,
      order: (k: string, o?: { ascending?: boolean }) => ((tri = k), (desc = o?.ascending === false), b),
      limit: (m: number) => ((max = m), b),
      update: (v: Ligne) => ((op = "update"), (valeurs = v), b),
      insert: (v: Ligne) => ((op = "insert"), (valeurs = v), b),
      maybeSingle: () => Promise.resolve({ data: exec()[0] ?? null, error: null }),
      single: () => Promise.resolve({ data: exec()[0] ?? null, error: null }),
      then: (ok: (x: unknown) => unknown) => Promise.resolve({ data: exec(), error: null }).then(ok),
    });
    return b;
  };
  return { from, rpc: () => Promise.resolve({ data: "contact1", error: null }) } as never;
}

const ev = { id: "ev", event_type: "inscription_conference" } as unknown as Evenement;
const hote = (id: string, nom: string) => ({ hote_id: id, nom_affiche: nom, email_reponse: "", fuseau: "Europe/Paris", max_par_jour: null, priorite: 2, horaire_id: null }) as unknown as Hote;
const rdv = (id: string, debut: string, hoteId: string): RdvCrm => ({
  id, debut, fin: new Date(Date.parse(debut) + 20 * 60000).toISOString(), prenom: "Zoé", nom: "Test", email: "z@exemple.fr", telephone: null,
  suivi: {}, contact_id: "contact1", lead_id: "lead1", call_id: null, jeton_reservation: null, hote_id: hoteId,
});

Deno.test("déplacement : le même call suit le rendez-vous, avec une trace", async () => {
  const tables: Record<string, Ligne[]> = {
    calls: [{ id: "call1", calendly_event_id: "agenda:r1", status: "planifie", scheduled_at: "2026-12-08T16:00:00.000Z", assigned_to: "sabrina", lead_id: "lead1", contact_id: "contact1" }],
    agenda_rdv: [{ id: "r1" }, { id: "r2" }],
  };
  const db = fausseBase(tables);
  const ancien = rdv("r1", "2026-12-08T16:00:00.000Z", "sabrina");
  const nouveau = rdv("r2", "2026-12-08T17:40:00.000Z", "hedi");
  await suiteCrm(db, "decale", nouveau, ev, hote("hedi", "Hedi"), ancien, "prospect");

  assertEquals(tables.calls.length, 1); // aucun nouveau call
  const c = tables.calls[0];
  assertEquals(c.status, "planifie");
  assertEquals(c.calendly_event_id, "agenda:r2");
  assertEquals(c.scheduled_at, "2026-12-08T17:40:00.000Z");
  assertEquals(c.assigned_to, "hedi");
  assertEquals(c.duration_minutes, 20);
  const t = tables.call_activities[0];
  assertEquals([t.call_id, t.action, t.old_value, t.new_value, t.user_id], ["call1", "deplace", "2026-12-08T16:00:00.000Z", "2026-12-08T17:40:00.000Z", null]);
  assertEquals(t.note, "par le prospect, confié à Hedi");
  assertEquals(tables.agenda_rdv.find((r) => r.id === "r2")?.call_id, "call1");
  assertEquals(nouveau.call_id, "call1");
});

Deno.test("déplacement d'un call déjà traité : son résultat est gardé, un nouveau call s'y rattache", async () => {
  const tables: Record<string, Ligne[]> = {
    calls: [{ id: "call1", calendly_event_id: "agenda:r1", status: "no_show", scheduled_at: "2026-12-08T16:00:00.000Z", assigned_to: "hedi", contact_id: "contact1" }],
    agenda_rdv: [{ id: "r1" }, { id: "r2" }],
    leads: [{ id: "lead1", contact_id: "contact1", status: "contacte", created_at: "2026-12-01" }],
  };
  const db = fausseBase(tables);
  await suiteCrm(db, "decale", rdv("r2", "2026-12-09T16:00:00.000Z", "hedi"), ev, hote("hedi", "Hedi"), rdv("r1", "2026-12-08T16:00:00.000Z", "hedi"), "equipe");

  assertEquals(tables.calls.length, 2);
  assertEquals(tables.calls[0].status, "no_show"); // pas écrasé en « annule »
  assertEquals(tables.calls[1].calendly_event_id, "agenda:r2");
  assertEquals(tables.calls[1].rescheduled_from, "call1");
  assertEquals(tables.call_activities ?? [], []);
});

Deno.test("annulation : inchangée (le call passe « annule »)", async () => {
  const tables: Record<string, Ligne[]> = {
    calls: [{ id: "call1", calendly_event_id: "agenda:r1", status: "planifie", lead_id: "lead1" }],
    leads: [{ id: "lead1", status: "call_booke" }],
  };
  await suiteCrm(fausseBase(tables), "annule", rdv("r1", "2026-12-08T16:00:00.000Z", "hedi"), ev, hote("hedi", "Hedi"));
  assertEquals(tables.calls[0].status, "annule");
  assertEquals(tables.leads[0].status, "contacte");
});
