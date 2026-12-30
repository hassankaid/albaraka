// Appels de la base vers une fonction (tâches planifiées) : ils portent un jeton
// tiré au hasard dans la base (secrets_internes, lisible par le
// serveur seul). Sans lui, n'importe qui connaissant l'adresse de la fonction
// pouvait la lancer.

// deno-lint-ignore no-explicit-any
type Admin = any;

/** L'appel vient-il bien de notre base ? Un jeton absent ou vide refuse toujours. */
export async function appelInterne(admin: Admin, req: Request, cle: string): Promise<boolean> {
  const recu = req.headers.get("x-jeton-interne");
  if (!recu) return false;
  const { data } = await admin.from("secrets_internes").select("valeur").eq("cle", cle).maybeSingle();
  return !!data?.valeur && recu === data.valeur;
}

export const refusInterne = () =>
  new Response(JSON.stringify({ error: "interdit" }), { status: 401, headers: { "Content-Type": "application/json" } });
