-- ─────────────────────────────────────────────────────────────────────────
-- Analyse d'appels : demandes de Sabrina des 24 et 25/12/2026.
--   1. la présentation : la phrase courte sans le nom des compétences, puis la conférence en trois
--      étapes juste avant l'invitation (référentiel Setting ADS v0.9 et scripts des élèves). L'objectif
--      de 2 000 € par mois est toujours suivi de « Ce n'est pas une garantie, ça dépend de ton travail » ;
--   2. dettes : la personne est invitée quand même ;
--   3. l'auto-critique : l'élève confirme avoir réécouté son appel, puis donne 2 points bien faits et
--      2 points à améliorer ; le coach peut coller celle de l'élève quand il dépose l'appel lui-même.
-- La v0.8 reste en base, désactivée (retour arrière : appels_referentiel_activer).
-- ─────────────────────────────────────────────────────────────────────────

-- ── auto-critique
alter table public.appels_analyses
  add column if not exists auto_reecoute boolean,
  add column if not exists auto_critique text;
comment on column public.appels_analyses.auto_reecoute is 'L''élève confirme avoir réécouté son appel en entier avant de l''envoyer (null : envoyé avant le 27/12/2026)';
comment on column public.appels_analyses.auto_critique is 'Auto-critique de l''élève collée par le coach quand c''est lui qui dépose l''appel';

drop function if exists public.appel_eleve_soumettre(uuid, text, text, text, boolean);
CREATE OR REPLACE FUNCTION public.appel_eleve_soumettre(p_id uuid, p_bien text, p_bloque text, p_resultat text DEFAULT NULL::text, p_prospect_informe boolean DEFAULT false, p_reecoute boolean DEFAULT NULL::boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  a appels_analyses;
  r appels_reglages;
  v_eleve text;
begin
  select * into a from appels_analyses where id = p_id and eleve_id = v_uid and origine = 'eleve' for update;
  if not found then
    raise exception 'Appel introuvable';
  end if;
  if a.statut <> 'brouillon' then
    raise exception 'Cet appel a déjà été envoyé à ton coach.';
  end if;
  if not appels_eleve_acces(v_uid) then
    raise exception 'L''envoi d''appels est réservé aux élèves du Parcours Setter/Closer.';
  end if;
  if length(btrim(coalesce(p_bien, ''))) < 10 or length(btrim(coalesce(p_bloque, ''))) < 10 then
    raise exception 'Réponds aux deux questions de ton auto-analyse (une phrase au moins pour chacune).';
  end if;
  -- p_reecoute absent : page ouverte avant la mise en ligne, on garde l'ancienne règle
  if p_reecoute is not null then
    if not p_reecoute then
      raise exception 'Réécoute ton appel en entier avant de l''envoyer, puis coche la case.';
    end if;
    if btrim(p_bien) !~ '^1\. .{10,}\n2\. .{10,}' or btrim(p_bloque) !~ '^1\. .{10,}\n2\. .{10,}' then
      raise exception 'Donne 2 points bien faits et 2 points à améliorer, avec une phrase pour chacun.';
    end if;
  end if;
  if a.nature = 'vrai' and p_resultat is null then
    raise exception 'Indique le résultat de ton appel.';
  end if;
  if a.nature = 'vrai' and not coalesce(p_prospect_informe, false) then
    raise exception 'Confirme que ton prospect a été prévenu de l''enregistrement et qu''il a donné son accord.';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'appels' and o.name = a.fichier_path) then
    raise exception 'L''enregistrement n''est pas encore arrivé sur la plateforme. Patiente quelques secondes et réessaie.';
  end if;
  select * into r from appels_reglages;
  if a.essai_de is null and r.quota_semaine is not null and _appel_envois_semaine(v_uid) >= r.quota_semaine then
    raise exception 'Tu as déjà envoyé % appel(s) cette semaine : c''est le maximum. Tu pourras en envoyer un nouveau à partir de lundi.', r.quota_semaine;
  end if;

  update appels_analyses
     set statut = 'depose', soumis_le = now(), maj_le = now(),
         auto_bien = left(btrim(p_bien), 2000), auto_bloque = left(btrim(p_bloque), 2000),
         auto_reecoute = p_reecoute,
         resultat = case when nature = 'vrai' then p_resultat end,
         prospect_informe = coalesce(p_prospect_informe, false)
   where id = p_id
  returning * into a;

  -- vrai appel rattaché à un lead : le résultat est noté sur sa fiche (une note, le statut du lead ne change pas)
  if a.lead_id is not null and a.essai_de is null then
    insert into lead_activities (lead_id, user_id, action, new_value, note)
    values (a.lead_id, v_uid, 'appel_enregistre', a.resultat,
            'Appel enregistré sur la plateforme (' || _appel_type_nom(a.type_appel) || '). Résultat indiqué : ' ||
            case a.resultat when 'rdv_pris' then 'RDV pris' when 'vente' then 'vente' when 'pas_qualifie' then 'pas qualifié' else 'à rappeler' end || '.');
  end if;

  select full_name into v_eleve from profiles where id = v_uid;
  perform _appel_prevenir_coachs(a, 'appel_soumis', 'Nouvel appel à traiter',
    coalesce(v_eleve, 'Un élève') || ' · ' || case a.nature when 'vrai' then 'Vrai appel' else 'Roleplay' end || ' · ' || _appel_type_nom(a.type_appel));
end $function$;
revoke all on function public.appel_eleve_soumettre(uuid, text, text, text, boolean, boolean) from public, anon;
grant execute on function public.appel_eleve_soumettre(uuid, text, text, text, boolean, boolean) to authenticated, service_role;

-- ── référentiel v0.9
insert into public.appels_referentiels (type_appel, version, contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, actif, format)
select type_appel, '0.9', contenu, grille, penalite_enregistrement, duree_min_s, duree_max_s, false, format
  from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.8'
on conflict (type_appel, version) do nothing;

do $maj$
declare
  p text[];
  c text;
begin
  select contenu into c from public.appels_referentiels where type_appel = 'setting_ads' and version = '0.9';
  if c is null then return; end if;
  foreach p slice 1 in array array[
    ['version 0.8 (24/12/2026)',
     'version 0.9 (27/12/2026)'],
    ['| P4 — Motiver + Invitation | 20 % | Motivation explorée, puis :',
     '| P4 — Motiver + Invitation | 20 % | Motivation explorée, puis la conférence présentée en trois étapes (exigence 5 bis), puis :'],
    ['5. Présenter ce qu''on fait (phrase officielle, 24/11/2026) : « Nous, on forme et on accompagne à des compétences métiers qui permettent de travailler en ligne, des compétences que tu peux monétiser : le setting, le closing et le community management. » Puis TOUJOURS une question (ou le retour à la question en cours, par exemple la fourchette). Détailler davantage (coachings, formations, disponibilité des coachs…) est une erreur : le reste est expliqué en conférence.',
     '5. Présenter ce qu''on fait (phrase de Sabrina, 24/12/2026) : « Nous, on forme et on accompagne à des compétences métiers qui permettent de travailler en ligne, des compétences que tu peux monétiser. » On ne cite PLUS le nom des compétences (setting, closing, community management, marketing, personal branding…) : les nommer est un point « moins grave », avec cette phrase à la place. Puis TOUJOURS une question (ou le retour à la question en cours, par exemple la fourchette). Si le prospect demande tôt dans l''appel ce qu''on propose, cette phrase courte suffit : la conférence se présente plus tard. Détailler l''offre (coachings, formations, disponibilité des coachs, tarifs…) reste une erreur.
5 bis. Présenter la conférence en trois étapes (règle de Sabrina, 24/12/2026), une fois les questions posées, juste avant l''invitation ou la confirmation de présence, MÊME si le prospect est déjà dans le groupe :
  « Dans la conférence, tu vas pouvoir voir trois étapes. Première étape, c''est une partie spirituelle, pour vraiment pouvoir travailler de manière alignée à ta foi. Deuxième étape, c''est une étape plutôt psychologique, dans laquelle on va vraiment mettre le doigt sur tout ce qui est processus cognitifs, donc les mécanismes mentaux qui t''empêchent de construire ton projet, qui t''empêchent d''avancer dans la vie et de passer à des actions concrètes qui vont te donner du résultat. Et troisième point, évidemment, une fois qu''on aura travaillé sur ces deux premières étapes, on te donnera un plan d''action clair, net et précis, en te présentant les opportunités qui existent aujourd''hui dans le digital : comment toi, tu peux en profiter et mettre en pratique certaines compétences pour monétiser, et pouvoir travailler n''importe où dans le monde. »
  « L''objectif qu''on se fixe dans l''écosystème, c''est de vous apprendre à stabiliser au moins 2 000 € par mois dans les six prochains mois. Ce n''est pas une garantie, ça dépend de ton travail. Est-ce que ça, du coup, ça peut te parler comme objectif ? »
  - Ce qui compte, ce sont les idées, avec les mots de l''élève : les trois étapes (la foi, les blocages, le plan d''action), puis l''objectif, puis une question. N''exige JAMAIS le mot à mot, et ne reproche pas une tournure différente.
  - Présentation absente, ou une étape oubliée : un point à travailler (P4), avec le passage qui manque dans « formulation ». Si le prospect a raccroché, a refusé, ou si l''appel s''arrête avant l''invitation, ne la réclame pas.
  - Cette présentation est ATTENDUE : ce n''est ni un pitch, ni un détail de l''offre, ni une explication trop longue. Ne la reproche jamais, ne conseille jamais de la raccourcir, et ne t''en sers jamais comme exemple d''un temps de parole trop élevé.
  - Les 2 000 € par mois sont un OBJECTIF, jamais une promesse. Si l''élève les garantit ou les promet (« tu vas gagner », « c''est sûr »), c''est un point à travailler. S''il donne l''objectif sans préciser que ce n''est pas une garantie, c''est un point « moins grave » : « Ce n''est pas une garantie, ça dépend de ton travail. »
  - Après la question sur l''objectif, l''élève laisse le prospect répondre, puis il avance.'],
    ['Dis chaque fois quelle explication raccourcir et quelle question poser pour rendre la parole au prospect.',
     'Dis chaque fois quelle explication raccourcir (jamais la présentation de la conférence en trois étapes, qui est attendue) et quelle question poser pour rendre la parole au prospect.'],
    ['- Pas de budget (règle du 23/12/2026, validée par Sidali) : ce n''est PAS un critère de disqualification.',
     '- Dettes, découvert (règle de Sabrina, 24/12/2026) : on invite quand même à la conférence, sans jamais pousser la personne à investir, et on le note pour le closer. Ne reproche jamais cette invitation.
- Pas de budget (règle du 23/12/2026, validée par Sidali) : ce n''est PAS un critère de disqualification.'],
    ['En setting en plus : donner le prix ou détailler l''offre. Inviter un prospect sans budget n''est PAS une erreur.',
     'En setting en plus : donner le prix ou détailler l''offre. Présenter la conférence en trois étapes, ou inviter un prospect sans budget, n''est PAS une erreur.'],
    ['Les règles du 23/12/2026 (ordre des questions, pas de budget) et du 24/12/2026 (conjoint) PRIMENT sur tout le reste',
     'Les règles du 23/12/2026 (ordre des questions, pas de budget) et du 24/12/2026 (conjoint, phrase de présentation sans le nom des compétences, conférence en trois étapes, dettes) PRIMENT sur tout le reste'],
    ['- → Ne pas détailler l’offre
',
     '- → Ne pas détailler l’offre : présenter seulement la conférence, en trois étapes, juste avant l’invitation
'],
    ['« On est un écosystème qui accompagne des musulmans à développer des compétences digitales concrètes — comme le marketing, la vente, le personal branding — et à générer des revenus en ligne de manière halal. On a des formations, du coaching au quotidien, et une vraie communauté. Mais chaque profil',
     '« On est un écosystème qui accompagne des musulmans à développer des compétences digitales concrètes, et à générer des revenus en ligne de manière halal. Mais chaque profil'],
    ['- INVITATION CONFÉRENCE
',
     '- PRÉSENTER LA CONFÉRENCE
- « Dans la conférence, tu vas pouvoir voir trois étapes. Première étape, c’est une partie spirituelle, pour vraiment pouvoir travailler de manière alignée à ta foi. »
- « Deuxième étape, c’est une étape plutôt psychologique, dans laquelle on va vraiment mettre le doigt sur tout ce qui est processus cognitifs, donc les mécanismes mentaux qui t’empêchent de construire ton projet, qui t’empêchent d’avancer dans la vie et de passer à des actions concrètes qui vont te donner du résultat. »
- « Et troisième point, évidemment, une fois qu’on aura travaillé sur ces deux premières étapes, on te donnera un plan d’action clair, net et précis, en te présentant les opportunités qui existent aujourd’hui dans le digital : comment toi, tu peux en profiter et mettre en pratique certaines compétences pour monétiser, et pouvoir travailler n’importe où dans le monde. »
- « L’objectif qu’on se fixe dans l’écosystème, c’est de vous apprendre à stabiliser au moins 2 000 € par mois dans les six prochains mois. Ce n’est pas une garantie, ça dépend de ton travail. Est-ce que ça, du coup, ça peut te parler comme objectif ? »
- → Laisser répondre, puis avancer.
- 
- INVITATION CONFÉRENCE
']
  ] loop
    if position(p[1] in c) = 0 then raise exception 'Passage introuvable : %', left(p[1], 80); end if;
    c := replace(c, p[1], p[2]);
  end loop;
  -- la même phrase, dans les retours modèles
  c := replace(c, 'monétiser : le setting, le closing et le community management. »', 'monétiser. »');
  update public.appels_referentiels set contenu = c where type_appel = 'setting_ads' and version = '0.9';
  update public.appels_referentiels set actif = (version = '0.9') where type_appel = 'setting_ads';
end $maj$;

-- ── scripts « Appel Découverte Ads » et « Appel Découverte Organique »
update public.script_phases set updated_at = now(), lines = '["Objectif : qualifier le prospect et l''inscrire à la conférence de dimanche.", "Le setter appelle DIRECTEMENT le prospect qui a rempli un formulaire. AUCUN échange préalable.", "", "CHECKLIST PRÉ-APPEL", "→ Vérifier les infos du formulaire : prénom, numéro, heure de soumission", "→ Appeler dans les 5 minutes si possible", "→ Lien groupe WhatsApp conférence prêt", "", "MINDSET DU SETTER", "→ Parler d''argent n''est pas tabou, c''est nécessaire", "→ Ne pas révéler le métier pendant l''appel", "→ Ne pas détailler l''offre : présenter seulement la conférence, en 3 étapes, juste avant l''invitation", "→ Creuser quand le prospect reste flou"]'::jsonb
 where id = 'eaeffdd9-2760-46e4-af03-2be7712348de';

update public.script_phases set updated_at = now(), cases = '[{"label": "Si le prospect demande « Vous proposez quoi ? »", "lines": ["« On est un écosystème qui accompagne des musulmans à développer des compétences digitales concrètes, et à générer des revenus en ligne de manière halal. Mais chaque profil est différent, c''est pour ça que je te pose quelques questions d''abord. Ça te va ? »"], "type": "pos"}]'::jsonb
 where id = 'e3af143d-2fa1-4e27-93e9-05d98cb1d4a6';

update public.script_phases set updated_at = now(), lines = '["Durée : 3-4 min", "« Qu''est-ce qui te motive le plus dans l''idée de créer une activité en ligne ? »", "→ Si pas clair : « C''est la liberté financière ? Un complément de revenu ? »", "« Ça fait combien de temps que t''as cette envie ? »", "", "PRÉSENTER LA CONFÉRENCE", "« Dans la conférence, tu vas pouvoir voir trois étapes. »", "« Première étape, c''est une partie spirituelle, pour vraiment pouvoir travailler de manière alignée à ta foi. »", "« Deuxième étape, c''est une étape plutôt psychologique, dans laquelle on va vraiment mettre le doigt sur tout ce qui est processus cognitifs, donc les mécanismes mentaux qui t''empêchent de construire ton projet, qui t''empêchent d''avancer dans la vie et de passer à des actions concrètes qui vont te donner du résultat. »", "« Et troisième point, évidemment, une fois qu''on aura travaillé sur ces deux premières étapes, on te donnera un plan d''action clair, net et précis, en te présentant les opportunités qui existent aujourd''hui dans le digital : comment toi, tu peux en profiter et mettre en pratique certaines compétences pour monétiser, et pouvoir travailler n''importe où dans le monde. »", "« L''objectif qu''on se fixe dans l''écosystème, c''est de vous apprendre à stabiliser au moins 2 000 € par mois dans les six prochains mois. Ce n''est pas une garantie, ça dépend de ton travail. Est-ce que ça, du coup, ça peut te parler comme objectif ? »", "→ Laisser répondre, puis avancer.", "", "INVITATION CONFÉRENCE", "« Écoute [Prénom], je te remercie pour ta sincérité. Qu''Allah te facilite. »", "« Du coup ce que je te propose, c''est de t''inviter à notre conférence privée de dimanche. C''est en ligne, gratuit, dimanche à 11h. Ça dure 2-3h. Tu te connectes dimanche ? »"]'::jsonb
 where id = '9d4df634-a7da-4079-9574-1edfa0c445cb';

update public.script_phases set updated_at = now(), lines = '["Durée : 3-4 min", "« Le monde du digital c''est un océan d''opportunités. Mais la plupart des gens ne savent pas par où commencer. Et pour nous les musulmans, on veut que ce soit halal. »", "« C''est pour ça qu''on a créé l''écosystème AL BARAKA. On accompagne des musulmans à développer des compétences concrètes de manière 100% halal. »", "« C''est pas juste des vidéos seul chez toi. C''est un écosystème avec des coachs, des outils IA, et des gens qui avancent avec toi. C''est comme avoir un GPS. »", "« Est-ce que ça te plaît ? »", "", "PRÉSENTER LA CONFÉRENCE", "« Dans la conférence, tu vas pouvoir voir trois étapes. »", "« Première étape, c''est une partie spirituelle, pour vraiment pouvoir travailler de manière alignée à ta foi. »", "« Deuxième étape, c''est une étape plutôt psychologique, dans laquelle on va vraiment mettre le doigt sur tout ce qui est processus cognitifs, donc les mécanismes mentaux qui t''empêchent de construire ton projet, qui t''empêchent d''avancer dans la vie et de passer à des actions concrètes qui vont te donner du résultat. »", "« Et troisième point, évidemment, une fois qu''on aura travaillé sur ces deux premières étapes, on te donnera un plan d''action clair, net et précis, en te présentant les opportunités qui existent aujourd''hui dans le digital : comment toi, tu peux en profiter et mettre en pratique certaines compétences pour monétiser, et pouvoir travailler n''importe où dans le monde. »", "« L''objectif qu''on se fixe dans l''écosystème, c''est de vous apprendre à stabiliser au moins 2 000 € par mois dans les six prochains mois. Ce n''est pas une garantie, ça dépend de ton travail. Est-ce que ça, du coup, ça peut te parler comme objectif ? »", "→ Laisser répondre, puis avancer."]'::jsonb
 where id = 'fe23fc2f-f76d-42a2-93be-146268ae2254';
