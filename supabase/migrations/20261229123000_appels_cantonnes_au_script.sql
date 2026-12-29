-- ─────────────────────────────────────────────────────────────────────────
-- Correction des appels Setting ADS v1.2 : on se cantonne au script des élèves (29/12/2026).
--   1. enregistrement non annoncé : plus de point en moins (le script n'en parle pas) ;
--   2. fin d'appel : la liste notée passe de 8 à 4 points, ceux de la phase 6 du script (groupe,
--      lien dans le groupe, horaire, engagement). Zoom, istikhara, lien 30 min avant, échange avec
--      le fondateur, rappel du matin, appel après la conférence et replay ne sont plus exigés.
-- Mêmes proportions de barème. La v1.1 reste en base, désactivée (retour arrière :
-- appels_referentiel_activer).
-- ─────────────────────────────────────────────────────────────────────────

insert into public.appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
select type_appel, '1.2', contenu, grille, 0, duree_min_s, duree_max_s, false, format
  from public.appels_referentiels where type_appel = 'setting_ads' and version = '1.1'
on conflict (type_appel, version) do nothing;

do $maj$
declare
  p text[];
  c text;
begin
  select contenu into c from public.appels_referentiels where type_appel = 'setting_ads' and version = '1.2';
  if c is null or position('version 1.2 (29/12/2026)' in c) > 0 then return; end if;
  foreach p slice 1 in array array[
    ['version 1.1 (29/12/2026)',
     'version 1.2 (29/12/2026)'],
    ['  N''exige pas pour autant ces questions : si l''élève ne les pose pas, ne le reproche pas pour cette seule raison.',
     '  N''exige pas pour autant ces questions : si l''élève ne les pose pas, ne le reproche pas pour cette seule raison.
0 bis. On s''en tient au script (décision du 29/12/2026) : ne reproche JAMAIS à l''élève de ne pas avoir dit ou fait une chose que le script ne lui demande pas. En particulier, ne signale jamais comme manquants, ne conseille pas et n''ajoute pas dans tes formulations : prévenir que l''appel est enregistré, télécharger Zoom, la prière de consultation (istikhara), le lien envoyé 30 minutes avant, l''échange avec Sidali avant la conférence, le message de rappel du matin, l''appel après la conférence, le replay. Si l''élève en parle de lui-même, ce n''est pas une faute (un rappel « la veille » est juste : c''est ce que dit le script). Un ancien retour ou un axe à suivre qui les réclamait ne compte plus.'],
    ['puis les 8 explications de fin d''appel (« Liste à cocher » plus bas). Note CALCULÉE à partir de la liste : 8 sur 8 = 10, 6 ou 7 = 8, 4 ou 5 = 5, 3 ou moins = 3 (un point partiel compte pour moitié).',
     'puis l''engagement à venir, comme dans la phase 6 du script (« Liste à cocher » plus bas). Note CALCULÉE à partir de la liste : 4 sur 4 = 10, 3 = 8, 2 = 5, moins de 2 = 3 (un point partiel compte pour moitié).'],
    ['8. La fin d''appel (P5/P6) : le setter accompagne le prospect avec les explications de la « Liste à cocher ». Si le prospect a dit qu''il ne pourra pas être présent, il ne déroule ni le Zoom, ni le lien 30 min avant, ni l''échange avec Sidali, ni l''horaire : il parle du replay. Si plusieurs explications manquent, fais-en un point à travailler qui les cite.',
     '8. La fin d''appel (P5/P6) : le setter suit la phase 6 du script, reprise dans la « Liste à cocher », et rien de plus. Si le prospect a dit qu''il ne pourra pas être présent, il ne déroule ni le lien, ni l''horaire, ni l''engagement. Si plusieurs points de la liste manquent, fais-en un point à travailler qui les cite, avec les phrases du script.'],
    ['- Replay (prospect qui ne pourra pas être là le dimanche) : ',
     '- Replay (seulement si le prospect le demande ou si l''élève en parle ; ne reproche jamais de ne pas en avoir parlé) : '],
    ['- Enregistrement : le setter doit informer le prospect que l''appel est enregistré. Indique dans le JSON si c''est fait (champ prospect_informe). S''il ne l''est pas, c''est une erreur légère (décision de Sidali du 31/10) : le code retire 1 point et l''affiche à part. Ne la classe jamais dans erreurs_critiques, dans les points à travailler ou dans les priorités, et ne parle pas d''obligation légale.',
     '- Enregistrement : le script ne demande pas de prévenir le prospect. Indique seulement dans le JSON si c''est fait (champ prospect_informe). S''il ne l''est pas, ce n''est PAS une erreur : n''en parle nulle part dans le retour et ne baisse aucune note (décision du 29/12/2026).'],
    ['et le script l''emporte sur les formules de la coach)',
     'le script l''emporte sur les formules de la coach, et on n''exige rien que le script ne demande pas)']
  ] loop
    if position(p[1] in c) = 0 then raise exception 'Passage introuvable : %', left(p[1], 80); end if;
    c := replace(c, p[1], p[2]);
  end loop;
  update public.appels_referentiels r
     set contenu = c,
         grille = (select jsonb_agg(case when g->>'code' = 'P5/P6'
                     then g || jsonb_build_object('bareme', '[[4, 10], [3, 8], [2, 5], [0, 3]]'::jsonb, 'liste', '[{"court": "groupe WhatsApp rejoint en direct", "detail": "Vérifier qu''il est bien dans le groupe WhatsApp de la conférence et, sinon, lui envoyer le lien et le faire rejoindre pendant l''appel."}, {"court": "infos et lien dans le groupe", "detail": "Lui dire que c''est dans ce groupe qu''il recevra les infos ou le lien pour se connecter. Dire que le lien arrive dans le groupe suffit pour « oui », même si c''est dit simplement ou maladroitement.", "presence": true}, {"court": "dimanche à 11 h, environ 2 h", "detail": "Donner l''horaire (dimanche à 11 h) et la durée (environ 2 h ; 2 h 30 ou 2 à 3 h conviennent aussi). Les deux dits, à n''importe quel moment de l''appel = « oui » ; un seul des deux = « partiel ». Ne pas exiger « sois à l''heure » ni « bloque-toi les 2 h ».", "presence": true}, {"court": "engagement à venir", "detail": "L''engager à venir : « Tu penses pouvoir être là sérieusement dimanche à 11h ? » ou équivalent, ou lui demander de prévenir par message en cas d''imprévu (l''un des deux suffit).", "presence": true}]'::jsonb)
                     else g end order by n)
                   from jsonb_array_elements(r.grille) with ordinality t(g, n))
   where type_appel = 'setting_ads' and version = '1.2';
  update public.appels_referentiels set actif = (version = '1.2') where type_appel = 'setting_ads';
end $maj$;
