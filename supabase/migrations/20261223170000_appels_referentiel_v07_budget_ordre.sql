-- ─────────────────────────────────────────────────────────────────────────
-- Analyse d'appels : référentiel Setting ADS v0.7 + scripts des élèves (23/12/2026).
--
-- Sabrina (23/12), validé par Sidali le même jour :
--   1. l'ordre des questions de qualification n'a pas d'importance, seulement la façon de les amener ;
--   2. « pas de budget » n'est plus un critère de disqualification : on pose la question, on invite
--      quand même à la conférence et on le note pour le closer.
--
-- La v0.6 reste en base, désactivée (retour arrière : appels_referentiel_activer). Les retours
-- modèles de la coach ont été alignés en base, hors de ce dépôt public. Les scripts « Appel
-- Découverte Ads » et « Appel Découverte Organique » disaient encore de clôturer.
-- ─────────────────────────────────────────────────────────────────────────

insert into public.appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
select type_appel, '0.7', contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, false, format
  from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.6'
on conflict (type_appel, version) do nothing;

do $maj$
declare
  p text[];
  c text;
begin
  select contenu into c from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.7';
  if c is null then return; end if;
  foreach p slice 1 in array array[
    ['version 0.6 (24/11/2026)',
     'version 0.7 (23/12/2026)'],
    ['coût de l''inaction, volonté de changer, budget et décision obtenus avant le pitch / l''invitation |',
     'coût de l''inaction, volonté de changer et décision explorés avant le pitch / l''invitation. En setting, la question du budget est posée, mais l''absence de budget n''empêche JAMAIS d''inviter |'],
    ['| Un CAPITAL DE DÉPART d''au moins 500 € (décision Sidali E=B), une fourchette suffit ; disqualification si zéro |',
     '| La question du budget est posée et bien amenée, et le setter obtient une réponse claire : un montant, une fourchette ou « je n''ai pas de budget ». On note la façon de poser la question, JAMAIS le montant. Pas de budget n''est pas un critère de disqualification (Sabrina et Sidali, 23/12/2026) |'],
    ['- Ordre de la qualification : le but, le pourquoi, la situation, le budget avec la fourchette, puis le temps. Un capital demandé avant le but et le pourquoi = trop tôt.',
     '- Ordre des questions (règle du 23/12/2026) : l''ordre des questions de qualification n''a PAS d''importance (but, pourquoi, situation, budget, temps, conjoint…). Ne le reproche jamais, ne le félicite pas non plus, n''en fais ni un point à travailler ni une priorité, et ne baisse aucune note pour ça. Le temps demandé avant le budget, par exemple, n''est pas un défaut. Ce qui compte : chaque question est bien amenée. Ne relève une question que si elle est mal amenée : posée brutalement, sans transition ni lien avec ce que le prospect vient de dire (par exemple le capital demandé dès les premières secondes). Dans ce cas, parle de la façon de l''amener, jamais de l''ordre.'],
    ['- Disqualification : les signaux que tu relèves sont le budget et le profil. Dès que le budget coince (fins de mois difficiles, découvert), poser la question directe du capital et ne pas la lâcher ; pas de budget = on clôt l''appel, poliment. Un appel court clos pour cette raison est un BON appel. Continuer à qualifier un prospect sans budget = du temps perdu (« valorise ton temps »). L''accent',
     '- Pas de budget (règle du 23/12/2026, validée par Sidali) : ce n''est PAS un critère de disqualification. Le setter pose quand même la question du budget. Si le prospect n''a pas de budget, ou très peu, le setter continue l''appel, l''invite à la conférence (ou vérifie qu''il est dans le groupe) et le note pour le closer. Ne reproche jamais d''avoir invité ou continué avec un prospect sans budget, et ne conseille jamais de clôturer pour cette raison. Si le setter a clos l''appel faute de budget, c''est un point à travailler : il fallait l''inviter quand même. Formulation attendue : « Pas de souci, merci pour ta franchise. La conférence est gratuite, viens dimanche à 11h : tu verras comment ça fonctionne. »
- Disqualification : le seul signal que tu relèves est le profil, jamais le budget. L''accent'],
    [' Exception : un appel clos tôt parce que le prospect n''a pas de budget est un bon appel (indique-le dans clos_sans_budget) : il n''est pas signalé.',
     ' Si le setter a clos l''appel parce que le prospect n''a pas de budget, indique-le dans clos_sans_budget.'],
    ['En setting en plus : donner le prix ou détailler l''offre ; inviter un prospect sans budget.',
     'En setting en plus : donner le prix ou détailler l''offre. Inviter un prospect sans budget n''est PAS une erreur.'],
    ['(par exemple des signaux de disqualification ignorés)',
     '(par exemple aucune question posée sur sa situation)'],
    ['## Règles de comportement
',
     '## Règles de comportement
Les règles du 23/12/2026 (ordre des questions, pas de budget) PRIMENT sur tout le reste : le script, les exemples de référence et les priorités des anciens retours, qui peuvent encore suivre les anciennes règles.
'],
    ['- → Un prospect sans budget = perte de temps pour tout le monde
',
     '- → Un prospect sans budget est quand même invité à la conférence. On le note pour le closer.
'],
    ['  - « Malheureusement nous on propose un réel accompagnement avec tout un écosystème, mais si t’as aucun budget, on ne pourra malheureusement pas t’aider. J’espère que tu vas trouver ce qui te correspond. Qu’Allah te facilite. Salamou ‘alaykoum. »',
     '  - « Pas de souci, merci pour ta franchise. »
  - → Ne clôture pas l’appel : continue tes questions, puis invite-le à la conférence. Note « pas de budget » pour le closer.'],
    ['  ### Cas − : Si pas qualifié — pas de budget
  - « Malheureusement dans ta situation actuelle ça serait pas adapté. Qu’Allah te facilite [Prénom]. Salamou ‘alaykoum. »',
     '  ### Cas + : Si pas de budget : l’inviter quand même
  - « La conférence est gratuite, viens dimanche à 11h : tu verras comment ça fonctionne. Tu te connectes ? »']
  ] loop
    if position(p[1] in c) = 0 then raise exception 'Passage introuvable : %', left(p[1], 80); end if;
    c := replace(c, p[1], p[2]);
  end loop;
  update public.appels_referentiels set contenu = c where type_appel = 'setting_ads' and version = '0.7';
end $maj$;

-- les scripts affichés aux élèves
update public.script_phases
   set cases = (select jsonb_agg(case when c->>'label' = 'Si pas de budget' then '{"type": "pos", "label": "Si pas de budget", "lines": ["« Pas de souci, merci pour ta franchise. »", "→ Ne clôture pas l''appel : continue tes questions, puis invite-le à la conférence.", "→ Note « pas de budget » pour le closer."]}'::jsonb else c end order by n)
                  from jsonb_array_elements(cases) with ordinality as x(c, n)), updated_at = now()
 where id = '8b8dacb8-0209-4882-8731-f540cdb64905';

update public.script_phases
   set cases = (select jsonb_agg(case when c->>'label' = 'Si pas qualifié — pas de budget' then '{"type": "pos", "label": "Si pas de budget : l''inviter quand même", "lines": ["« La conférence est gratuite, viens dimanche à 11h : tu verras comment ça fonctionne. Tu te connectes ? »"]}'::jsonb else c end order by n)
                  from jsonb_array_elements(cases) with ordinality as x(c, n)), updated_at = now()
 where id = '9d4df634-a7da-4079-9574-1edfa0c445cb';

update public.script_phases
   set cases = (select jsonb_agg(case when c->>'label' = 'Si zéro budget' then '{"type": "pos", "label": "Si zéro budget", "lines": ["« Pas de souci, merci pour ta franchise. »", "→ Ne clôture pas l''appel : invite-le quand même à la conférence, elle est gratuite.", "→ Note « pas de budget » pour le closer."]}'::jsonb else c end order by n)
                  from jsonb_array_elements(cases) with ordinality as x(c, n)), updated_at = now()
 where id = '979db30a-b462-4a67-be2d-8bf06a937c34';

-- activation : la v0.7 remplace la v0.6
update public.appels_referentiels set actif = (version = '0.7')
 where type_appel = 'setting_ads'
   and exists (select 1 from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.7');
