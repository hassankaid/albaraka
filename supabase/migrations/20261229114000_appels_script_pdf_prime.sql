-- ─────────────────────────────────────────────────────────────────────────
-- Correction des appels Setting ADS v1.1 : le script (PDF des élèves) l'emporte sur les formules de
-- la coach quand les deux diffèrent (réponse de Sabrina, 29/12/2026 : « laisse la correction sur ce
-- que demande le pdf »). Temps, durée de la conférence, « vous proposez quoi ? », réponse vague.
-- Inchangés : l'enregistrement non annoncé (1 point, décision de Sidali du 31/10) et la liste de
-- fin d'appel, sauf la durée. La v1.0 reste en base, désactivée.
-- Les 3 exemples de référence alignés sont appliqués en base seulement (dépôt public) :
-- ~/Projets/albaraka-scripts/29-12-2026/exemples-v1.1.sql
-- ─────────────────────────────────────────────────────────────────────────

insert into public.appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
select type_appel, '1.1', contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, false, format
  from public.appels_referentiels where type_appel = 'setting_ads' and version = '1.0'
on conflict (type_appel, version) do nothing;

do $maj$
declare
  p text[];
  c text;
begin
  select contenu into c from public.appels_referentiels where type_appel = 'setting_ads' and version = '1.1';
  if c is null or position('version 1.1 (29/12/2026)' in c) > 0 then return; end if;
  foreach p slice 1 in array array[
    ['version 1.0 (29/12/2026)',
     'version 1.1 (29/12/2026)'],
    ['elles PRIMENT sur le script et sur le calibrage
Elles viennent des corrections réelles de la coach. Quand le script de référence dit autre chose (2 à 3 h par jour, conférence de 2 à 3 h, présentation de l''offre, invitation à la conférence), ce sont elles qui comptent, et ce sont leurs formulations que tu proposes dans « formulation ».',
     'elles PRIMENT sur le calibrage
Elles viennent des corrections réelles de la coach. Quand le script de référence donne une phrase ou un chiffre différent sur le même sujet, c''est le SCRIPT qui compte (décision de Sabrina, 29/12/2026), et ce sont ses phrases que tu proposes dans « formulation ».'],
    [', ni une erreur qui revient, sauf si une exigence de la coach ci-dessous demande explicitement autre chose sur ce sujet. Un ancien retour',
     ', ni une erreur qui revient, ni un axe à suivre, même si une règle ci-dessous donne une autre formule. Un ancien retour'],
    ['Une version approximative (« Ouais, t''as dû cliquer comme ça ») n''est PAS',
     'La formule du script est tout aussi bonne : « OK, peut-être que t''as cliqué sur plusieurs pubs alors. Qu''est-ce qui t''intéresse dans le fait de créer une activité en ligne ? ». Une version approximative (« Ouais, t''as dû cliquer comme ça ») SANS question derrière n''est PAS'],
    ['t''aurais une petite fourchette ? 500, 1 000, 1 500… ça se situerait où ? ». Quand le prospect esquive, c''est cette fourchette par tranches qu''on propose (de préférence à « tout le monde n''est pas à l''aise à parler d''argent »).',
     't''aurais une petite fourchette ? 1 000, 1 500, 2 000 € ? ». La question du script (« t''aurais un petit capital de départ à mobiliser ? ») convient aussi. Quand le prospect esquive, on propose la fourchette par tranches ; la commencer par « Je comprends, tout le monde n''est pas à l''aise pour parler d''argent », comme dans le script, est très bien.'],
    ['5. Présenter ce qu''on fait (phrase de Sabrina, 24/12/2026) : « Nous, on forme et on accompagne à des compétences métiers qui permettent de travailler en ligne, des compétences que tu peux monétiser. »',
     '5. Présenter ce qu''on fait (phrase du script) : « On est un écosystème dans lequel tu vas pouvoir évoluer et développer plusieurs compétences, des compétences que tu peux monétiser. Et toi, aujourd''hui, tu cherches quoi concrètement ? » L''autre phrase connue des élèves est tout aussi bonne : « Nous, on forme et on accompagne à des compétences métiers qui permettent de travailler en ligne, des compétences que tu peux monétiser. »'],
    ['6. Le temps en question fermée (P3B/D) : « Est-ce que tu pourrais te dégager environ 2 h par jour ? C''est ce qu''on préconise. » (2 h, pas 2 à 3 h). « T''as combien de temps ? » appelle toujours « ça dépend » : partiel.',
     '6. Le temps (P3B/D), comme dans le script : « Et côté temps, t''aurais combien d''heures par jour à consacrer à cette activité ? ». Si le prospect répond moins de 2 h : « OK, c''est un peu juste. Pour que ça fonctionne, il faut compter au moins 2-3h par jour. C''est quelque chose que tu pourrais dégager ? ». Ne reproche JAMAIS la question ouverte (« combien d''heures », « combien de temps »), ni « 2 à 3 h ». « Est-ce que tu pourrais te dégager environ 2 h par jour ? » est juste aussi. Ce qui se relève : le temps n''est pas demandé du tout, la réponse reste floue (« ça dépend ») et l''élève passe à autre chose, ou il insiste après un non clair.'],
    ['ne propose JAMAIS la formule d''invitation du script (« je te propose de t''inviter… Ça dure 2-3h… »)',
     'ne propose JAMAIS l''ancienne formule d''invitation (« je te propose de t''inviter… »)'],
    ['seule la question « ça t''intéresserait ? » est une faute.',
     'seule la question « ça t''intéresserait ? » est une faute. Durée : le script annonce « environ 2h » ; 2 h, 2 h 30 ou « 2 à 3 h » sont justes, ne les corrige jamais. « 1 h » est faux.'],
    ['validées le 24/11/2026) : elles PRIMENT aussi sur le script',
     'validées le 24/11/2026)'],
    ['L''idée, c''est de te réserver ces 3 heures pour la conférence. »',
     'L''idée, c''est de te réserver ces 2 heures pour la conférence. »'],
    ['(une phrase du script n''est jamais une faute)',
     '(une phrase du script n''est jamais une faute, et le script l''emporte sur les formules de la coach)'],
    ['PRIMENT sur tout le reste : le script, les exemples',
     'PRIMENT sur tout le reste : les exemples']
  ] loop
    if position(p[1] in c) = 0 then raise exception 'Passage introuvable : %', left(p[1], 80); end if;
    c := replace(c, p[1], p[2]);
  end loop;
  update public.appels_referentiels
     set contenu = c,
         grille = replace(replace(grille::text,
           'début à 11 h, environ 2 h 30', 'début à 11 h, environ 2 h'),
           'La conférence commence à 11 h et dure environ 2 h 30 : prévoir ce temps-là.',
           'La conférence commence à 11 h et dure environ 2 h : prévoir ce temps-là (2 h 30 ou 2 à 3 h : compté comme fait).')::jsonb
   where type_appel = 'setting_ads' and version = '1.1';
  update public.appels_referentiels set actif = (version = '1.1') where type_appel = 'setting_ads';
end $maj$;
