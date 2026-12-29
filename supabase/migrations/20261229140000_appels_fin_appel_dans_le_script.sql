-- ─────────────────────────────────────────────────────────────────────────
-- Correction des appels Setting ADS v1.3 : les explications de fin d'appel restent attendues
-- (Sabrina, 29/12/2026), et elles sont ajoutées au script des élèves (PDF, phase 6).
-- La liste notée est celle de la v1.1 (8 points, plus le replay pour un prospect absent) ; un rappel
-- la veille convient aussi. L'enregistrement non annoncé reste sans pénalité.
-- Le texte ajouté au script est appliqué en base seulement (dépôt public) :
-- ~/Projets/albaraka-scripts/29-12-2026/script-v1.3.sql
-- ─────────────────────────────────────────────────────────────────────────

insert into public.appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
select v2.type_appel, '1.3', v2.contenu,
       replace(v1.grille::text, 'Le setter lui envoie un message de rappel le matin, et il met aussi un rappel de son côté.',
               'Le setter lui envoie un message de rappel le matin (la veille convient aussi), et il met aussi un rappel de son côté.')::jsonb,
       0, v2.duree_min_s, v2.duree_max_s, false, v2.format
  from public.appels_referentiels v2
  join public.appels_referentiels v1 on v1.type_appel = v2.type_appel and v1.version = '1.1'
 where v2.type_appel = 'setting_ads' and v2.version = '1.2'
on conflict (type_appel, version) do nothing;

do $maj$
declare
  p text[];
  c text;
begin
  select contenu into c from public.appels_referentiels where type_appel = 'setting_ads' and version = '1.3';
  if c is null or position('version 1.3 (29/12/2026)' in c) > 0 then return; end if;
  foreach p slice 1 in array array[
    ['version 1.2 (29/12/2026)',
     'version 1.3 (29/12/2026)'],
    [' : prévenir que l''appel est enregistré, télécharger Zoom, la prière de consultation (istikhara), le lien envoyé 30 minutes avant, l''échange avec Sidali avant la conférence, le message de rappel du matin, l''appel après la conférence, le replay. Si l''élève en parle de lui-même, ce n''est pas une faute (un rappel « la veille » est juste : c''est ce que dit le script). Un ancien retour ou un axe à suivre qui les réclamait ne compte plus.',
     ' : prévenir que l''appel est enregistré. Les explications de fin d''appel (Zoom, prière de consultation, lien 30 minutes avant, échange avec Sidali, rappel, appel après la conférence, replay) font partie du script, phase 6 : elles restent attendues (Sabrina, 29/12/2026).'],
    ['puis l''engagement à venir, comme dans la phase 6 du script (« Liste à cocher » plus bas). Note CALCULÉE à partir de la liste : 4 sur 4 = 10, 3 = 8, 2 = 5, moins de 2 = 3 (un point partiel compte pour moitié).',
     'puis les 8 explications de fin d''appel de la phase 6 du script (« Liste à cocher » plus bas). Note CALCULÉE à partir de la liste : 8 sur 8 = 10, 6 ou 7 = 8, 4 ou 5 = 5, 3 ou moins = 3 (un point partiel compte pour moitié).'],
    ['8. La fin d''appel (P5/P6) : le setter suit la phase 6 du script, reprise dans la « Liste à cocher », et rien de plus. Si le prospect a dit qu''il ne pourra pas être présent, il ne déroule ni le lien, ni l''horaire, ni l''engagement. Si plusieurs points de la liste manquent, fais-en un point à travailler qui les cite, avec les phrases du script.',
     '8. La fin d''appel (P5/P6) : le setter accompagne le prospect avec les explications de la « Liste à cocher ». Si le prospect a dit qu''il ne pourra pas être présent, il ne déroule ni le Zoom, ni le lien 30 min avant, ni l''échange avec Sidali, ni l''horaire : il parle du replay. Si plusieurs explications manquent, fais-en un point à travailler qui les cite. Propose les phrases de la phase 6 du script.'],
    ['- Replay (seulement si le prospect le demande ou si l''élève en parle ; ne reproche jamais de ne pas en avoir parlé) : ',
     '- Replay (prospect qui ne pourra pas être là le dimanche) : ']
  ] loop
    if position(p[1] in c) = 0 then raise exception 'Passage introuvable : %', left(p[1], 80); end if;
    c := replace(c, p[1], p[2]);
  end loop;
  update public.appels_referentiels set contenu = c where type_appel = 'setting_ads' and version = '1.3';
  update public.appels_referentiels set actif = (version = '1.3') where type_appel = 'setting_ads';
end $maj$;
