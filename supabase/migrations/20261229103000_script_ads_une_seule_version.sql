-- ─────────────────────────────────────────────────────────────────────────
-- Script « Appel découverte ADS » : une seule version (remontée de Sabrina, 29/12/2026).
-- Les cours contenaient deux scripts différents : le PDF « Script - Appel découverte ADS » et un
-- Word, « M10 SCRIPT APPEL DECOUVERTE ADS » (module 10, Setting/Closing et Liberty). Le PDF devient
-- la seule version :
--   1. les deux emplacements du Word ouvrent le même fichier que le PDF ;
--   2. référentiel Setting ADS v1.0 : une phrase du script n'est jamais reprochée, sauf exigence
--      contraire de la coach.
-- Le texte du script (référentiel et script_phases, repris mot pour mot du PDF) est appliqué en base
-- seulement : le dépôt est public. Copie et retour arrière : ~/Projets/albaraka-scripts/29-12-2026.
-- La v0.9 reste en base, désactivée (retour arrière : appels_referentiel_activer).
-- ─────────────────────────────────────────────────────────────────────────

-- ── les deux emplacements du Word
update public.chapitre_ressources w
   set titre = p.titre, type = p.type, url = p.url, rubrique = p.rubrique
  from public.chapitre_ressources p
 where w.titre = 'M10 SCRIPT APPEL DECOUVERTE ADS' and w.type = 'fichier'
   and p.titre = 'Script - Appel découverte ADS' and p.type = 'fichier' and p.url like 'stockage:%.pdf';

-- ── référentiel v1.0
insert into public.appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
select type_appel, '1.0', contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, false, format
  from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.9'
on conflict (type_appel, version) do nothing;

do $maj$
declare
  p text[];
  c text;
begin
  select contenu into c from public.appels_referentiels where type_appel = 'setting_ads' and version = '1.0';
  if c is null or position('version 1.0 (29/12/2026)' in c) > 0 then return; end if;
  foreach p slice 1 in array array[
    ['version 0.9 (27/12/2026)',
     'version 1.0 (29/12/2026)'],
    ['ce sont elles qui comptent, et ce sont leurs formulations que tu proposes dans « formulation ».
',
     'ce sont elles qui comptent, et ce sont leurs formulations que tu proposes dans « formulation ».
0. Le script de référence (29/12/2026) est le PDF que les élèves ont dans leurs cours. Une question ou une phrase qui vient de ce script n''est JAMAIS une faute : ne la reproche pas, ne conseille pas de l''éviter, n''en fais ni un point à travailler, ni une priorité, ni une erreur qui revient, sauf si une exigence de la coach ci-dessous demande explicitement autre chose sur ce sujet. Un ancien retour qui la reprochait ne compte plus. En particulier :
  - le pré-engagement « t''es plutôt du genre à foncer, ou à repousser encore et réfléchir ? » est une question normale du script, même dite autrement (« foncer ou réfléchir ») : ne dis pas qu''elle crée l''hésitation. Elle ne remplace pas la confirmation de présence, qui reste attendue ;
  - la reformulation « Si je résume bien… C''est bien ça ? » et le résumé du budget « tu peux mobiliser environ… » sont attendus : ce ne sont ni des petits mots ni des longueurs ;
  - l''aisance à l''oral se demande si besoin seulement ; relancer plusieurs fois après une réponse claire reste maladroit.
  N''exige pas pour autant ces questions : si l''élève ne les pose pas, ne le reproche pas pour cette seule raison.
'],
    ['PRIMENT sur tout le reste : le script,',
     'et du 29/12/2026 (une phrase du script n''est jamais une faute) PRIMENT sur tout le reste : le script,']
  ] loop
    if position(p[1] in c) = 0 then raise exception 'Passage introuvable : %', left(p[1], 80); end if;
    c := replace(c, p[1], p[2]);
  end loop;
  update public.appels_referentiels set contenu = c where type_appel = 'setting_ads' and version = '1.0';
  update public.appels_referentiels set actif = (version = '1.0') where type_appel = 'setting_ads';
end $maj$;
