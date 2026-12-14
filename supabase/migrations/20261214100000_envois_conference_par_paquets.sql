-- Envois de la conférence : toute la liste, par paquets (14/12/2026).
--
-- Chaque étape (rappels, lien Zoom, replay…) appelait une seule fois la
-- fonction d'envoi, plafonnée à 300 mails ou 250 SMS par appel. Le reste de la
-- liste — toujours les derniers inscrits, rangés par ordre d'inscription — ne
-- recevait rien, et le journal affichait « fait ». Le 13/12, 183 inscrits sur
-- 483 n'ont pas eu le mail du lien Zoom et 233 pas le SMS.
--
-- Désormais, tant que la réponse de la fonction indique qu'il reste des
-- destinataires, le paquet suivant part à la vérification suivante (environ
-- 3 minutes plus tard), jusqu'à 12 paquets et dans l'heure qui suit l'heure
-- prévue. Au-delà, l'étape est close et une alerte part aux témoins.

alter table public.conference_envois_journal
  add column if not exists paquets integer not null default 1;

CREATE OR REPLACE FUNCTION public.tick_envois_conference(p_maintenant timestamp with time zone DEFAULT now(), p_simulation boolean DEFAULT false)
 RETURNS TABLE(conference_date date, etape text, action text, detail text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
#variable_conflict use_column
declare
  v_aujourdhui date := (p_maintenant at time zone 'Europe/Paris')::date;
  c record;
  s record;
  j record;
  v_id bigint;
  v_req bigint;
  v_resp record;
  v_nb integer;
  v_slug text;
  v_conf date;
  v_video text;
  v_json jsonb;
  v_encore boolean;
begin
  if not p_simulation then
    for j in
      select * from conference_envois_journal jj
      where jj.statut = 'declenche' and jj.declenche_a < p_maintenant - interval '3 minutes'
    loop
      v_slug := 'conf_' || replace(j.conference_date::text, '-', '_');
      if j.canal = 'mail' then
        select count(*) into v_nb from email_campaign_sends where campaign_slug = v_slug and email_seq = j.seq and status = 'sent';
      else
        select count(*) into v_nb from sms_campaign_sends where campaign_slug = v_slug || '_sms' and sms_seq = j.seq;
      end if;
      select r.status_code, r.timed_out, r.error_msg, r.content
        into v_resp from net._http_response r where r.id = j.request_id;

      -- Un appel d'envoi s'arrête à 300 mails ou 250 SMS. Jusqu'au 14/12/2026,
      -- l'étape passait « faite » après ce premier paquet : sur 483 inscrits à
      -- la conférence du 13/12, 183 n'ont pas reçu le lien Zoom par mail et 233
      -- pas le SMS (toujours les derniers inscrits). La réponse de la fonction
      -- dit s'il reste du monde : on relance alors le paquet suivant, la
      -- fonction écartant d'elle-même ceux qui l'ont déjà reçu.
      v_encore := false;
      if v_nb > 0 and v_resp.status_code = 200 and v_resp.content is not null then
        begin
          v_json := v_resp.content::jsonb;
          if j.canal = 'mail' then
            v_encore := coalesce((v_json->>'processed')::int, 0) > 0
                        and (v_json->>'processed')::int >= coalesce((v_json->>'max_used')::int, 300);
          else
            v_encore := coalesce((v_json->>'restants_apres_appel')::int, 0) > 0;
          end if;
        exception when others then
          v_encore := false;
        end;
      end if;

      if v_encore and j.paquets < 12 and p_maintenant < j.prevu_a + interval '60 minutes' then
        v_req := declencher_envoi_conference(j.conference_date, j.canal, j.seq, false);
        update conference_envois_journal set request_id = v_req, declenche_a = p_maintenant, paquets = j.paquets + 1,
               detail = v_nb || ' envoi(s) journalisé(s), paquet ' || (j.paquets + 1) || ' lancé'
        where id = j.id;
        conference_date := j.conference_date; etape := j.etape; action := 'paquet_suivant'; detail := v_nb || ' envois'; return next;
      elsif v_nb > 0 then
        update conference_envois_journal set statut = 'fait', verifie_a = p_maintenant,
               detail = v_nb || ' envoi(s) journalisé(s) en ' || j.paquets || ' paquet(s)'
                        || coalesce(' — réponse ' || v_resp.status_code, '')
                        || case when v_encore then ' — INCOMPLET' else '' end
        where id = j.id;
        if v_encore then
          perform alerter_envois_conference(
            'Conférence du ' || to_char(j.conference_date, 'DD/MM') || ' : envoi incomplet (' || j.etape || ')',
            'L''étape « ' || j.etape || ' » a envoyé ' || v_nb || ' message(s) en ' || j.paquets
            || ' paquet(s), mais il restait encore des destinataires quand les relances se sont arrêtées.');
        end if;
        conference_date := j.conference_date; etape := j.etape; action := 'verifie_fait'; detail := v_nb || ' envois'; return next;
      elsif j.declenche_a < p_maintenant - interval '20 minutes' then
        update conference_envois_journal set statut = 'echec', verifie_a = p_maintenant,
               detail = 'Aucun envoi constaté. Réponse : ' || coalesce(v_resp.status_code::text, 'aucune')
                        || coalesce(' / ' || v_resp.error_msg, '') || coalesce(' / ' || left(v_resp.content, 400), '')
        where id = j.id;
        perform alerter_envois_conference(
          'Conférence du ' || to_char(j.conference_date, 'DD/MM') || ' : envoi en échec (' || j.etape || ')',
          'L''étape « ' || j.etape || ' » a été déclenchée à ' || to_char(j.declenche_a at time zone 'Europe/Paris', 'DD/MM HH24:MI')
          || ' (Paris) mais aucun envoi n''a été constaté 20 minutes plus tard. Réponse de la fonction : '
          || coalesce(v_resp.status_code::text, 'aucune') || coalesce(' / ' || v_resp.error_msg, '') || coalesce(' / ' || left(v_resp.content, 400), ''));
        conference_date := j.conference_date; etape := j.etape; action := 'verifie_echec'; detail := null; return next;
      end if;
    end loop;
  end if;

  -- Confirmation d'inscription. Elle ne suit pas le calendrier de la
  -- conférence mais l'inscription elle-même : pas d'entrée au journal, qui est
  -- unique par étape. C'est la fonction d'envoi qui écarte ceux qui l'ont déjà
  -- reçue ; on ne l'appelle que s'il reste quelqu'un à confirmer, et jamais
  -- deux fois en deux minutes pour éviter deux envois simultanés.
  if not p_simulation then
    select cc.conference_date into v_conf from conference_courante() cc;
    if v_conf is not null and v_conf >= date '2026-09-27' then
      v_slug := 'conf_' || replace(v_conf::text, '-', '_');
      select count(*) into v_nb
      from leads l
      join contacts ct on ct.id = l.contact_id
      where l.conference_date = v_conf and l.source is distinct from 'site_vitrine'
        and ct.email is not null
        and not exists (
          select 1 from email_campaign_sends es
          where es.campaign_slug = v_slug and es.email_seq = 20
            and es.recipient_email = lower(trim(ct.email)));

      if v_nb > 0 and not exists (
        select 1 from email_campaign_sends es
        where es.campaign_slug = v_slug and es.email_seq = 20
          and es.sent_at > p_maintenant - interval '2 minutes'
      ) then
        perform rafraichir_liste_conference(v_conf, 'mail');
        v_req := declencher_envoi_conference(v_conf, 'mail', 20, false);
        conference_date := v_conf; etape := 'confirmation'; action := 'declenche';
        detail := v_nb || ' inscription(s) à confirmer'; return next;
      end if;
    end if;
  end if;

  for c in
    select cf.* from conferences cf
    where cf.envois_auto
      and cf.conference_date >= date '2026-09-20'
      and cf.conference_date between v_aujourdhui - 4 and v_aujourdhui + 6
  loop
    for s in select * from planning_envois_conference(c.conference_date) where prevu_a <= p_maintenant loop
      if exists (select 1 from conference_envois_journal jj where jj.conference_date = c.conference_date and jj.etape = s.etape) then
        continue;
      end if;

      conference_date := c.conference_date; etape := s.etape;

      if p_maintenant > s.prevu_a + s.fenetre then
        action := 'trop_tard';
        detail := 'Prévu à ' || to_char(s.prevu_a at time zone 'Europe/Paris', 'DD/MM HH24:MI');
        if not p_simulation then
          insert into conference_envois_journal (conference_date, etape, canal, seq, prevu_a, declenche_a, statut, detail)
          values (c.conference_date, s.etape, s.canal, s.seq, s.prevu_a, p_maintenant, 'trop_tard', detail)
          on conflict do nothing returning id into v_id;
          if v_id is not null then
            perform alerter_envois_conference(
              'Conférence du ' || to_char(c.conference_date, 'DD/MM') || ' : envoi non parti (' || s.libelle || ')',
              'L''envoi « ' || s.libelle || ' », prévu le ' || to_char(s.prevu_a at time zone 'Europe/Paris', 'DD/MM à HH24:MI')
              || ', n''est pas parti à temps. Il a été annulé pour ne pas envoyer un message devenu faux.');
          end if;
        end if;
        return next;
        continue;
      end if;

      -- Tous les messages qui portent le bouton du groupe WhatsApp.
      if s.etape in ('nurturing_j5','nurturing_j4','nurturing_j3','nurturing_j2','j1_rappel','h2','m10','m15')
         and c.whatsapp_group_url is null then
        action := 'bloque';
        detail := 'Groupe WhatsApp non renseigné';
        if not p_simulation then
          insert into conference_envois_journal (conference_date, etape, canal, seq, prevu_a, declenche_a, statut, detail)
          values (c.conference_date, s.etape, s.canal, s.seq, s.prevu_a, p_maintenant, 'bloque', detail)
          on conflict do nothing returning id into v_id;
          if v_id is not null then
            perform alerter_envois_conference(
              'Conférence du ' || to_char(c.conference_date, 'DD/MM') || ' : « ' || s.libelle || ' » bloqué',
              'Le groupe WhatsApp de la conférence du ' || to_char(c.conference_date, 'DD/MM')
              || ' n''est pas renseigné dans /admin/conferences. L''envoi « ' || s.libelle || ' » n''est pas parti.');
          end if;
        end if;
        return next;
        continue;
      end if;

      -- Les trois mails de nurturing ne partent pas sans leur vidéo : le
      -- destinataire recevrait un emplacement vide à la place du lien.
      v_video := case s.etape
        when 'nurturing_j5' then c.video1_url
        when 'nurturing_j3' then c.video2_url
        when 'nurturing_j2' then c.video3_url
      end;
      if s.etape in ('nurturing_j5','nurturing_j3','nurturing_j2') and v_video is null then
        action := 'bloque';
        detail := 'Lien vidéo non renseigné';
        if not p_simulation then
          insert into conference_envois_journal (conference_date, etape, canal, seq, prevu_a, declenche_a, statut, detail)
          values (c.conference_date, s.etape, s.canal, s.seq, s.prevu_a, p_maintenant, 'bloque', detail)
          on conflict do nothing returning id into v_id;
          if v_id is not null then
            perform alerter_envois_conference(
              'Conférence du ' || to_char(c.conference_date, 'DD/MM') || ' : « ' || s.libelle || ' » bloqué',
              'Le lien de la vidéo n''est pas renseigné sur la fiche de la conférence du '
              || to_char(c.conference_date, 'DD/MM') || '. L''envoi « ' || s.libelle
              || ' » n''est pas parti, pour ne pas expédier un message sans son lien.');
          end if;
        end if;
        return next;
        continue;
      end if;

      action := 'declenche';
      detail := s.libelle;
      if not p_simulation then
        v_id := null;
        insert into conference_envois_journal (conference_date, etape, canal, seq, prevu_a, declenche_a, statut)
        values (c.conference_date, s.etape, s.canal, s.seq, s.prevu_a, p_maintenant, 'declenche')
        on conflict do nothing returning id into v_id;
        if v_id is null then
          continue;
        end if;
        v_nb := rafraichir_liste_conference(c.conference_date, s.canal);
        v_req := declencher_envoi_conference(c.conference_date, s.canal, s.seq, false);
        update conference_envois_journal set request_id = v_req, detail = v_nb || ' ajout(s) à la liste' where id = v_id;
      end if;
      return next;
    end loop;
  end loop;
end;
$function$;
