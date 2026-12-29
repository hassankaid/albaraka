"""Analyse d'appels AL BARAKA : le travail d'une machine d'analyse (Vercel Sandbox, la même
machine modèle que le Studio).

Lancé par /api/appels/demarrer avec, en variables d'environnement :
  APPEL_ID, JETON             l'appel et son jeton à usage unique (fonctions appel_job_*)
  MODE                        complet | analyse (voix inversées : on ne refait que l'analyse)
                              | transcription (appel envoyé par un élève : le texte seulement)
  LIENS                       {"source": url signée, "audio": url de dépôt signée, "audio_path": chemin,
                               "capture": "visio" quand l'appel a été enregistré en visio (une voix par canal)}
  SUPABASE_URL, SUPABASE_ANON pour l'avancement
  OPENROUTER_API_KEY          Whisper, Gemini, Claude
  STOP_URL, STOP_TOKEN        pour éteindre la machine en fin de travail

La chaîne a été mise au point sur un vrai appel de Sabrina (banc d'essai du 23-25/10/2026) :
  1. son en 16 kHz mono, transcription Whisper au mot, par morceaux d'environ 100 s ;
  2. Gemini Flash écoute l'audio et rend les tours de parole (élève / prospect), en corrigeant
     les mots que Whisper rate (hijra, istikhara…) : 99,4 % des mots attribués comme Gemini Pro ;
  3. les tours sont recalés sur les mots horodatés de Whisper (temps de parole, silences) ;
  4. Claude Haiku note l'appel avec le référentiel du type d'appel (en base, pas dans ce dépôt) et
     les exemples de référence validés par les coachs (exemples_de_reference) ;
  5. le code vérifie chaque citation (mot pour mot) et calcule la note avec les poids de la grille ;
     une étape munie d'une « liste » (P5/P6 depuis la v0.5 : les 8 explications de fin d'appel
     validées par Sabrina le 12/11/2026) est notée par le code, avec le barème du référentiel,
     à partir des points que l'IA a cochés.
Depuis le 24/11/2026 (référentiel v0.6, format « coach ») : le retour suit la structure de Sabrina
(verdict, réussites, points à travailler avec la phrase exacte, 3 priorités), sans note pour l'élève ;
les retours des exemples de référence arrivent à l'IA mot pour mot ; modèle Claude Sonnet.
Coût mesuré : environ 0,06 $ pour un appel de 6 min (format v1, Haiku), 0,12 à 0,20 $ en format coach. Chaque appel à l'IA va au journal
ia_consommations (appel_job_cout), jamais sur la ligne de l'appel : les coûts sont réservés à l'admin.
"""
import base64
import concurrent.futures as cf
import difflib
import io
import json
import os
import re
import subprocess
import time
import traceback
import unicodedata
import urllib.error
import urllib.request
import wave

import numpy as np

STT = "openai/whisper-large-v3-turbo"
VOIX = "google/gemini-3.8-flash"
ANALYSE = "anthropic/claude-haiku-5.5"
# Format « coach » (24/11/2026) : Sonnet, le plus proche du ton de Sabrina au banc d'essai du 22/11
ANALYSE_COACH = "anthropic/claude-sonnet-5.5"
# Whisper accepte le zéro conservation ; Gemini et Claude : pas de collecte des données
PRIVE = {"zdr": True, "data_collection": "deny"}
SANS_COLLECTE = {"data_collection": "deny"}
DUREE_MAX_S = 90 * 60
MORCEAU_S = 100  # transcription
FENETRE_VOIX_S = 20 * 60  # séparation des voix : Gemini écoute au plus 20 min d'un coup

APPEL, JETON = os.environ.get("APPEL_ID", ""), os.environ.get("JETON", "")
MODE = os.environ.get("MODE", "complet")
LIENS = json.loads(os.environ.get("LIENS") or "{}")
DOSSIER = "/tmp/appel"


# ---------------------------------------------------------------- échanges
def _http(url, corps=None, methode=None, entetes=None, delai=120):
    donnees = corps if isinstance(corps, (bytes, type(None))) else json.dumps(corps).encode()
    r = urllib.request.Request(url, data=donnees, method=methode, headers=entetes or {})
    with urllib.request.urlopen(r, timeout=delai) as rep:
        return rep.read()


def rpc(fonction, **params):
    cle = os.environ["SUPABASE_ANON"]
    brut = _http(f"{os.environ['SUPABASE_URL']}/rest/v1/rpc/{fonction}", params,
                 entetes={"apikey": cle, "Authorization": f"Bearer {cle}", "Content-Type": "application/json"})
    return json.loads(brut) if brut else None


def etape(nom):
    print(f"[{time.strftime('%H:%M:%S')}] {nom}", flush=True)
    rpc("appel_job_maj", p_id=APPEL, p_jeton=JETON, p_etape=nom)


class ServiceIA(ValueError):
    """L'IA refuse les appels (crédit épuisé, clé refusée) : inutile d'insister.
    `detail` garde la réponse exacte d'OpenRouter : elle part au CEO, jamais à l'élève."""

    def __init__(self, detail=""):
        super().__init__("Le service d'intelligence artificielle ne répond plus. L'équipe est prévenue : "
                         "relance l'analyse un peu plus tard.")
        self.detail = detail


def raison_refus(e):
    """Le message d'erreur d'OpenRouter (ex. « Insufficient credits »), sans rien d'autre."""
    try:
        brut = e.read().decode("utf-8", "replace")
    except Exception:
        return ""
    try:
        err = json.loads(brut).get("error") or {}
        return str(err.get("message") or brut)[:300]
    except Exception:
        return brut[:300]


REFUS_PASSAGER_MAX = 4
REFUS_PASSAGER_PAUSE_S = 60  # 401/403 et 402 « in-flight » : OpenRouter refuse parfois quelques minutes, on retente


def openrouter(chemin, corps, prive=SANS_COLLECTE, essais=3, delai=300):
    echecs = refus = 0
    while True:
        try:
            return json.loads(_http("https://openrouter.ai/api/v1" + chemin, {**corps, "provider": prive},
                                    entetes={"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}",
                                             "Content-Type": "application/json"}, delai=delai))
        except urllib.error.HTTPError as e:
            raison = raison_refus(e)
            print(f"OpenRouter {e.code} sur {chemin} ({corps.get('model')}) : {raison}", flush=True)
            if e.code in (401, 402, 403):
                # 401/403 : refus passager possible. 402 « in-flight » : crédit bas et d'autres demandes
                # en cours (05/12/2026, 18 h) ; OpenRouter dit de réessayer quand elles seront terminées.
                # Autre 402 = crédit épuisé : inutile d'attendre.
                passager = e.code != 402 or "in-flight" in raison.lower()
                if not passager or refus >= REFUS_PASSAGER_MAX:
                    raise ServiceIA(f"OpenRouter {e.code} ({corps.get('model')}) : {raison}") from e
                refus += 1
                time.sleep(REFUS_PASSAGER_PAUSE_S)
                continue
            echecs += 1
            if echecs >= essais:
                raise
            time.sleep(3 * echecs)
        except Exception:
            echecs += 1
            if echecs >= essais:
                raise
            time.sleep(3 * echecs)


def noter_cout(modele, reponses, quoi):
    cout = sum((r.get("usage") or {}).get("cost") or 0 for r in reponses)
    try:
        rpc("appel_job_cout", p_id=APPEL, p_jeton=JETON, p_modele=modele, p_cout=round(cout, 6), p_etape=quoi)
    except Exception as e:  # le journal ne doit jamais faire échouer l'analyse
        print("coût non noté :", e, flush=True)


def objet_json(texte):
    texte = re.sub(r"^```(json)?|```$", "", (texte or "").strip()).strip()
    m = re.search(r"\{.*\}", texte, re.S)
    if not m:
        raise ValueError("réponse sans JSON")
    return json.loads(m.group(0))


# ---------------------------------------------------------------- son
PART_AUDIBLE_MIN = 0.10  # un appel normal : 60 à 80 % ; un micro qui ne capte rien : moins de 5 %
# Un enregistrement juste trop BAS n'est pas vide (14/12/2026 : deux appels de Sabrina, enregistreur
# Windows et WhatsApp, parole vers −45 dB sur un fond muet, refusés alors qu'on les entend bien en
# montant le son). On le remonte avant le contrôle et la transcription.
NIVEAU_CIBLE_DB = -20.0  # les passages les plus forts (2 %) ramenés à ce niveau
GAIN_MAX_DB = 30.0
CONTRASTE_MIN_DB = 20.0  # la parole doit ressortir du fond : un micro mort (souffle régulier) n'est pas remonté


def niveaux_db(wav):
    """Le niveau de chaque tranche de 50 ms, en dB."""
    a, sr = lire_wav(wav)
    n = max(1, int(sr * 0.05))
    if len(a) < n:
        return np.array([])
    tranches = (np.asarray(a[:len(a) // n * n], dtype=np.float32) / 32768).reshape(-1, n)  # lire_wav rend des entiers 16 bits
    rms = np.sqrt((tranches ** 2).mean(axis=1))
    return 20 * np.log10(np.maximum(rms, 1e-9))


def gain_necessaire(db):
    """Le gain (dB) qui remet un enregistrement trop bas à un niveau normal ; 0 pour un enregistrement
    normal, et 0 aussi quand rien ne ressort du fond (on ne fait pas passer un micro mort pour un appel)."""
    if not len(db):
        return 0.0
    haut, fond = np.percentile(db, 98), np.percentile(db, 10)
    if haut - fond < CONTRASTE_MIN_DB:
        return 0.0
    return float(min(GAIN_MAX_DB, max(0.0, NIVEAU_CIBLE_DB - haut)))


def part_audible(db, gain=0.0):
    """La part de l'enregistrement où l'on entend quelque chose (tranches au-dessus de −40 dB, une fois remonté)."""
    if not len(db):
        return 0.0
    return float((db + gain > -40).mean())


def duree_du_son(chemin):
    """La durée en secondes, ou None si le fichier ne la porte pas (un enregistrement fait par un
    navigateur n'a pas de durée dans son en-tête : ffprobe répond « N/A »)."""
    brut = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", chemin],
                          capture_output=True, text=True).stdout.strip()
    try:
        return float(brut)
    except ValueError:
        return None


def preparer_son(source):
    annoncee = duree_du_son(source)
    if annoncee is not None and annoncee > DUREE_MAX_S:
        raise ValueError(f"L'appel dure {int(annoncee // 60)} min : la limite est de 90 min.")
    wav, mp3 = f"{DOSSIER}/appel.wav", f"{DOSSIER}/appel.mp3"
    # -t : un fichier sans durée annoncée ne peut pas dépasser la limite non plus
    conversion = subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", source, "-vn", "-ac", "1", "-ar", "16000",
                                 "-t", str(DUREE_MAX_S + 60), wav], capture_output=True, text=True)
    # la durée qui fait foi est celle du son converti
    duree = duree_du_son(wav) if conversion.returncode == 0 else None
    if not duree or duree <= 0:
        raise ValueError("Le fichier ne contient pas de son lisible.")
    if duree > DUREE_MAX_S:
        raise ValueError(f"L'appel dure {int(duree // 60)} min : la limite est de 90 min.")
    db = niveaux_db(wav)
    gain = gain_necessaire(db)
    if part_audible(db, gain) < PART_AUDIBLE_MIN:
        # sans ce contrôle, la transcription « invente » des mots sur du silence et l'erreur tombe plus loin,
        # avec un message trompeur (essai du 03/12/2026 : micro qui n'avait rien capté)
        raise ValueError("On n'entend presque rien dans cet enregistrement : le micro n'a pas capté les voix. "
                         "Vérifie le volume et refais l'enregistrement.")
    if gain >= 1:
        # la transcription et l'écoute partent du son remonté ; le limiteur évite la saturation des pics
        remonte = f"{DOSSIER}/appel_remonte.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-af", f"volume={gain:.1f}dB,alimiter=limit=0.95",
                        "-ac", "1", "-ar", "16000", remonte], check=True)
        os.replace(remonte, wav)
        print(f"son trop bas : remonté de {gain:.1f} dB", flush=True)
    subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", wav, "-b:a", "48k", mp3], check=True)
    return duree, wav, mp3


def lire_wav(chemin):
    with wave.open(chemin) as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype=np.int16), w.getframerate()


def wav_octets(echantillons, sr):
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes(echantillons.tobytes())
    return buf.getvalue()


def bornes_calmes(a, sr, longueur):
    """Morceaux d'environ `longueur` secondes, coupés au point le plus calme à ±8 s."""
    duree = len(a) / sr
    pas = int(0.2 * sr)
    energie = np.array([np.abs(a[i:i + pas]).mean() for i in range(0, max(1, len(a) - pas), pas)])
    bornes, t = [0.0], float(longueur)
    while t < duree - 30:
        lo, hi = int((t - 8) / 0.2), min(len(energie), int((t + 8) / 0.2))
        b = (lo + int(np.argmin(energie[lo:hi]))) * 0.2 + 0.1 if hi > lo else t
        bornes.append(b)
        t = b + longueur
    bornes.append(duree)
    return bornes


# ---------------------------------------------------------------- 1. transcription
VOCABULAIRE = ("Appel de prospection AL BARAKA. Salamou 'alaykoum, wa 'alaykoum salam, inshaAllah, al hamdouliLah, "
               "BismiLah, macha'Allah, qu'Allah te facilite, barakAllahou fik, tawakkul, hijra, istikhara, Sidali, "
               "conférence, dimanche, WhatsApp, Zoom, formulaire.")


def transcrire(wav):
    a, sr = lire_wav(wav)
    bornes = bornes_calmes(a, sr, MORCEAU_S)

    def morceau(i):
        s, f = bornes[i], bornes[i + 1]
        d = openrouter("/audio/transcriptions", {
            "model": STT, "language": "fr", "response_format": "verbose_json",
            "timestamp_granularities": ["word", "segment"], "prompt": VOCABULAIRE,
            "input_audio": {"data": base64.b64encode(wav_octets(a[int(s * sr):int(f * sr)], sr)).decode(), "format": "wav"}},
            prive=PRIVE)
        return s, d

    with cf.ThreadPoolExecutor(6) as ex:
        resultats = list(ex.map(morceau, range(len(bornes) - 1)))
    noter_cout(STT, [d for _, d in resultats], "transcription")
    mots, segments = [], []
    for s, d in resultats:
        mots += [{"w": x["word"].strip(), "s": round(s + x["start"], 2), "e": round(s + x["end"], 2)}
                 for x in d.get("words") or [] if x.get("word", "").strip()]
        segments += [{"s": round(s + x["start"], 2), "e": round(s + x["end"], 2), "t": x["text"].strip()}
                     for x in d.get("segments") or [] if x.get("text", "").strip()]
    if len(mots) < 20:
        raise ValueError("On n'entend presque rien dans cet enregistrement : vérifie le fichier.")
    return mots, segments


# ---------------------------------------------------------------- 2. voix séparées
CONSIGNE_VOIX = """Tu reçois l'enregistrement audio d'un appel téléphonique de prospection (français, avec des expressions arabes courantes) et une transcription automatique Whisper horodatée, qui NE sépare PAS les voix et contient des erreurs.
Deux personnes : SETTER = la personne qui appelle et mène l'appel (l'élève évalué) ; PROSPECT = la personne appelée.
Travail : en écoutant l'audio, produis la transcription découpée en tours de parole, dans l'ordre.
- Chaque tour : locuteur, début et fin en secondes (approximatifs, appuie-toi sur les horodatages Whisper), texte.
- Le texte doit être VERBATIM, fidèle à ce qui est dit (garde les hésitations courtes, les « ouais », « ok »). Corrige uniquement les erreurs de Whisper en écoutant (ex. « hijra », « istikhara », noms propres).
- Coupe un segment Whisper en plusieurs tours quand deux personnes parlent dedans. Un « ok », « d'accord » de l'autre personne au milieu = tour séparé.
- Ignore les bruits ; un passage inaudible : « [inaudible] ».
- Si tu n'es pas sûr du locuteur d'un tour, mets "doute": true.
Réponds UNIQUEMENT en JSON : {"tours":[{"loc":"SETTER"|"PROSPECT","debut":0.0,"fin":0.0,"texte":"...","doute":false}]}"""


def separer_voix(mp3, segments, duree):
    """Gemini écoute l'appel par fenêtres de 20 min au plus (un appel de closing peut durer 1 h)."""
    fenetres, t = [], 0.0
    while t < duree - 1:
        fenetres.append((t, min(duree, t + FENETRE_VOIX_S)))
        t += FENETRE_VOIX_S

    def fenetre(f):
        a, b = f
        dans = [s for s in segments if a <= (s["s"] + s["e"]) / 2 < b]
        extrait = f"{DOSSIER}/voix_{int(a)}.mp3"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(a), "-to", str(b), "-i", mp3, "-c", "copy", extrait], check=True)
        texte = "\n".join(f"[{s['s'] - a:.1f}-{s['e'] - a:.1f}] {s['t']}" for s in dans)
        d = openrouter("/chat/completions", {
            "model": VOIX, "temperature": 0, "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": CONSIGNE_VOIX + "\n\nTranscription Whisper :\n" + texte},
                {"type": "input_audio", "input_audio": {"data": base64.b64encode(open(extrait, "rb").read()).decode(), "format": "mp3"}}]}],
            "usage": {"include": True}}, delai=600)
        tours = objet_json(d["choices"][0]["message"]["content"]).get("tours") or []
        for x in tours:
            x["debut"], x["fin"] = float(x.get("debut") or 0) + a, float(x.get("fin") or 0) + a
        return d, tours

    with cf.ThreadPoolExecutor(4) as ex:
        resultats = list(ex.map(fenetre, fenetres))
    noter_cout(VOIX, [d for d, _ in resultats], "voix")
    tours = [x for _, ts in resultats for x in ts if (x.get("texte") or "").strip() and x.get("loc") in ("SETTER", "PROSPECT")]
    if not tours:
        raise ValueError("Les voix n'ont pas pu être séparées.")
    return tours


# ---------------------------------------------------------------- 2 bis. deux voix sur deux canaux (visio)
def nombre_de_canaux(source):
    brut = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries", "stream=channels", "-of", "csv=p=0", source],
                          capture_output=True, text=True).stdout.strip()
    return int(brut) if brut.isdigit() else 1


def recadrer_mots(mots, wav):
    """Sur un canal où l'on se tait la moitié du temps, la transcription étire parfois un mot sur tout
    un silence (« Wa » de 0,4 s à 13,4 s : essai du 04/12/2026), ce qui inverse des tours de parole.
    Un mot ne dure pas plus d'une seconde et demie : on le ramène du côté où l'on entend vraiment la voix."""
    a, sr = lire_wav(wav)
    a = np.asarray(a, dtype=np.float32) / 32768

    def voix_entendue(t0, t1):
        morceau = a[int(max(0, t0) * sr):int(max(0, t1) * sr)]
        return len(morceau) > 0 and float(np.sqrt((morceau ** 2).mean())) > 0.01

    for m in mots:
        if m["e"] - m["s"] > 1.5:
            if voix_entendue(m["e"] - 0.4, m["e"]) and not voix_entendue(m["s"], m["s"] + 0.4):
                m["s"] = round(m["e"] - 0.5, 2)
            else:
                m["e"] = round(m["s"] + 0.5, 2)
    return mots


def transcrire_deux_canaux(source):
    """Roleplay en visio : la voix de l'élève est sur le canal gauche, celle de son partenaire sur le
    canal droit (useSalleVisio). Chaque canal est transcrit à part : on sait toujours qui parle,
    sans faire écouter l'appel à un autre modèle. Renvoie (tours, nombre de mots), ou None si l'un
    des deux canaux est muet (on retombe alors sur la séparation habituelle)."""
    voix = {}
    for loc, canal in (("SETTER", "c0"), ("PROSPECT", "c1")):
        wav = f"{DOSSIER}/canal_{loc.lower()}.wav"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", source, "-vn", "-af", f"pan=mono|c0={canal}", "-ar", "16000", wav], check=True)
        if part_audible(wav) < 0.02:
            return None
        try:
            mots_du_canal, segments = transcrire(wav)
            voix[loc] = (recadrer_mots(mots_du_canal, wav), segments)
        except ValueError:  # moins de 20 mots sur ce canal : un prospect très bref reste possible
            if loc == "SETTER":
                return None
            voix[loc] = ([], [])
    # On repart des MOTS (horodatés au mot près) : les horaires des phrases sont trop larges quand un
    # canal est silencieux la moitié du temps (essai du 03/12/2026 : des tours se retrouvaient inversés).
    mots = sorted(({"loc": loc, **m} for loc, (ms, _) in voix.items() for m in ms), key=lambda m: m["s"])

    def coller(texte, mot):
        """Les mots arrivent découpés (« c », « 'est », « dis », « -moi ») : l'apostrophe et le trait d'union
        d'un mot composé se recollent, la ponctuation aussi ; un tiret de dialogue, lui, reste séparé."""
        if not texte:
            return mot
        if mot[0] in "'’" or mot[0] in ",.;:!?…" or (mot[0] == "-" and len(mot) > 1 and mot[1].isalpha() and texte[-1].isalpha()):
            return texte + mot
        return texte + " " + mot

    tours = []
    for m in mots:
        # même personne, et moins de 2 s de blanc : le tour de parole continue
        if tours and tours[-1]["loc"] == m["loc"] and m["s"] - tours[-1]["t1"] < 2.0:
            tours[-1]["texte"] = coller(tours[-1]["texte"], m["w"])
            tours[-1]["t1"] = m["e"]
        else:
            tours.append({"loc": m["loc"], "texte": m["w"], "t0": m["s"], "t1": m["e"]})
    # un mot isolé de l'autre au milieu d'une phrase (« oui », « d'accord ») ne coupe pas le tour en deux
    fusion = []
    for x in tours:
        if (len(fusion) >= 2 and fusion[-2]["loc"] == x["loc"] and len(fusion[-1]["texte"].split()) <= 2
                and x["t0"] - fusion[-2]["t1"] < 2.5 and fusion[-1]["t1"] - fusion[-1]["t0"] < 1.2):
            court = fusion.pop()
            fusion[-1]["texte"] = coller(fusion[-1]["texte"], x["texte"])
            fusion[-1]["t1"] = x["t1"]
            fusion.append(court)
        else:
            fusion.append(x)
    tours = fusion
    for n, x in enumerate(tours, 1):
        x["n"] = n
    return (tours, sum(len(mots) for mots, _ in voix.values())) if tours else None


# ---------------------------------------------------------------- 3. recalage et mesures
def norm(s):
    s = unicodedata.normalize("NFD", (s or "").lower())
    return re.findall(r"[a-z0-9]+", "".join(c for c in s if unicodedata.category(c) != "Mn"))


def recaler(tours, mots):
    """Chaque tour reçoit le début et la fin réels de ses mots (Whisper), et son temps de parole."""
    W = [(k, i) for i, m in enumerate(mots) for k in norm(m["w"])]
    G = [(k, j) for j, x in enumerate(tours) for k in norm(x["texte"])]
    sm = difflib.SequenceMatcher(None, [k for k, _ in G], [k for k, _ in W], autojunk=False)
    lien = {}
    for a, b, n in sm.get_matching_blocks():
        for d in range(n):
            lien.setdefault(G[a + d][1], set()).add(W[b + d][1])
    sortie = []
    for j, x in enumerate(tours):
        ids = sorted(lien.get(j, ()))
        t = {"n": j + 1, "loc": x["loc"], "texte": x["texte"].strip(), "doute": bool(x.get("doute"))}
        if ids:
            t["t0"], t["t1"] = mots[ids[0]]["s"], mots[ids[-1]]["e"]
            t["parole"] = round(sum(min(mots[i]["e"] - mots[i]["s"], 1.5) for i in ids), 2)
        else:
            t["t0"], t["t1"], t["parole"] = round(x["debut"], 2), round(x["fin"], 2), 0.0
        sortie.append(t)
    return sortie


def avec_voix(tours, inversees):
    if not inversees:
        return tours
    autre = {"SETTER": "PROSPECT", "PROSPECT": "SETTER"}
    return [{**t, "loc": autre[t["loc"]]} for t in tours]


def mesurer(tours, duree):
    temps = {"SETTER": 0.0, "PROSPECT": 0.0}
    for t in tours:
        temps[t["loc"]] += t["parole"]
    total = sum(temps.values()) or 1
    questions = [{"tour": a["n"], "t": round(a["t1"], 1), "silence_s": round(max(0, b["t0"] - a["t1"]), 1)}
                 for a, b in zip(tours, tours[1:])
                 if a["loc"] == "SETTER" and b["loc"] == "PROSPECT" and a["texte"].rstrip().endswith("?")]
    return {"duree_s": round(duree, 1), "parole_s": {k: round(v, 1) for k, v in temps.items()},
            "part_setter_pct": round(100 * temps["SETTER"] / total, 1),
            "part_prospect_pct": round(100 * temps["PROSPECT"] / total, 1), "questions_setter": questions}


# ---------------------------------------------------------------- 4. analyse
SCHEMA = """{
 "type_coherent": true, "remarque_type": "", "prospect_informe": false,
 "erreurs_critiques": [{"titre":"","explication":"","tour":0,"citation":""}],
 "etapes": [{"code":"P1","nom":"","note":0,"justification":"","citations":[{"tour":0,"texte":""}]}],
 "regles": [{"code":"R1","statut":"respectée|partielle|violée|non applicable","mesure":"","commentaire":"","tour":0,"citation":""}],
 "mots_faiblesse": [{"tour":0,"citation":""}],
 "objections": [{"numero":"","nom":"","tour":0,"citation":"","care_applique":"oui|partiel|non","commentaire":""}],
 "analyse_globale": "",
 "points_forts": [{"titre":"","pourquoi":"","etape":"","regle":"","tour":0,"citation":""}],
 "axes": [{"titre":"","probleme":"","pourquoi":"","formulation_ideale":"","etape":"","tour":0,"citation":""}],
 "conseil_prioritaire": {"etape":"","texte":""},
 "encouragement": "",
 "fiche_closer": {"prenom":"","ville_ou_pays":"","situation":"","budget":"","score_couleur":"VERT|ORANGE|ROUGE","motivations":"","conjoint":"","notes_closer":""}
}"""

# Format « coach » (référentiel v0.6, 24/11/2026) : la structure des retours de Sabrina. Les étapes
# restent notées pour le coach ; l'élève voit la note globale et son temps de parole depuis le 24/12/2026
# (Sabrina), ajoutés au message par le site ; les règles R1-R7,
# les objections et les mots de faiblesse ne sont plus demandés.
SCHEMA_COACH = """{
 "type_coherent": true, "remarque_type": "", "prospect_informe": false,
 "prospect_absent": false, "clos_sans_budget": false,
 "erreurs_critiques": [{"titre":"","explication":"","tour":0,"citation":""}],
 "etapes": [{"code":"P1","nom":"","note":0,"non_jouee":false,"justification":"","citations":[{"tour":0,"texte":""}]}],
 "retour": {
  "verdict": "",
  "point_principal": null,
  "reussites": [""],
  "points": [{"titre":"","constat":"","formulation":"","suite":"","moins_grave":false,"tour":0,"citation":""}],
  "priorites": ["","",""]
 },
 "fiche_closer": {"prenom":"","ville_ou_pays":"","situation":"","budget":"","score_couleur":"VERT|ORANGE|ROUGE","motivations":"","conjoint":"","notes_closer":""}
}"""

CONSIGNE_COACH = """# Ce que tu rends
- « etapes » : une note sur 10 et une justification courte par étape. Elles sont pour le coach seulement : l'élève voit la note globale, calculée et ajoutée automatiquement.
- « non_jouee » : true UNIQUEMENT si l'étape n'a pas eu lieu du tout parce que l'appel s'arrête avant (roleplay partiel) ; elle ne compte alors pas dans la note. Une étape que l'élève aurait dû faire et qu'il a sautée n'est PAS « non jouée » : elle vaut 0.
- « prospect_absent » : true si le prospect a dit qu'il ne pourra pas être présent à la conférence.
- « clos_sans_budget » : true si le setter a clos l'appel parce que le prospect n'a pas de budget, sans l'inviter à la conférence.
- « retour » : le retour que l'élève lira, EXACTEMENT au format des retours de la coach (section « Format du retour » du référentiel et ses modèles) :
  - « verdict » : une phrase d'ouverture, comme le fait la coach ;
  - « point_principal » : null, sauf s'il y a UN problème qui domine tout l'appel (alors {"titre": "", "texte": ""}) ;
  - « reussites » : puces courtes de 4 à 10 mots, sans explication ; liste VIDE si l'appel est faible ;
  - « points » : dans l'ORDRE de l'appel, autant que nécessaire (souvent 4 à 8), les points mineurs en dernier avec "moins_grave": true. Pour chacun : « constat » = ce que l'élève a dit ou fait (ses mots entre « ») et pourquoi ça ne va pas, en 1 à 3 phrases ; « formulation » = la phrase exacte à dire la prochaine fois, sans 👉 (ou chaîne vide) ; « suite » = une phrase après la formulation si utile (sinon chaîne vide) ; « tour » et « citation » = le passage de la transcription concerné, copié mot pour mot ;
  - « priorites » : exactement 3 priorités pour le prochain appel, une ligne chacune.
- Style : tutoiement, phrases courtes et directes, aucun jargon (« axe », « levier », « point à consolider »…), aucun numéro de tour ni horodatage dans les textes, aucune note chiffrée ni pourcentage de temps de parole (ils sont ajoutés automatiquement au-dessus du retour), jamais « le code », « les mesures » ou « l'IA ».
- Tu n'entends pas la voix : ne juge ni l'intonation, ni l'énergie, ni le rythme, ni l'accent. Le coach les ajoutera s'il le souhaite.
"""

mmss = lambda s: f"{int(s // 60)}:{int(s % 60):02d}"


def texte_retour(r, prenom=""):
    """Le retour au format coach, tel que l'élève le lit (même texte que texteEleve côté site)."""
    lignes = ["📞 Analyse de ton appel", ""]
    if prenom:
        lignes += [f"Salamou ‘alaykoum {prenom},", ""]
    if (r.get("verdict") or "").strip():
        lignes += [r["verdict"].strip(), ""]
    pp = r.get("point_principal") or {}
    if (pp.get("titre") or "").strip() and not pp.get("retire"):
        lignes += [f"⚠️ Le point principal : {pp['titre'].strip()}", (pp.get("texte") or "").strip(), ""]
    reussites = [x.get("texte") if isinstance(x, dict) else x for x in r.get("reussites") or []
                 if not (isinstance(x, dict) and x.get("retire"))]
    reussites = [x.strip() for x in reussites if (x or "").strip()]
    if reussites:
        lignes += ["✅ Ce qui a bien marché"] + [f"• {x}" for x in reussites] + [""]
    points = [p for p in r.get("points") or [] if not p.get("retire")]
    if points:
        lignes += ["⚠️ Points à travailler", ""]
    for i, p in enumerate(points, 1):
        titre = (p.get("titre") or "").strip()
        lignes.append(f"{i}. {titre}" + (" (moins grave)" if p.get("moins_grave") and "moins grave" not in titre else ""))
        if (p.get("constat") or "").strip():
            lignes.append(p["constat"].strip())
        f = (p.get("formulation") or "").strip()
        if f:
            lignes.append(f"👉 {f if f.startswith('«') else '« ' + f.strip('« »') + ' »'}")
        if (p.get("suite") or "").strip():
            lignes.append(p["suite"].strip())
        lignes.append("")
    priorites = [x.strip() for x in r.get("priorites") or [] if (x or "").strip()]
    if priorites:
        lignes.append("🎯 Pour ton prochain appel, en priorité")
        lignes += [f"{i}. {x}" for i, x in enumerate(priorites, 1)]
    return "\n".join(lignes).strip()


def exemples_de_reference(exemples):
    """Les retours validés et cochés « exemple de référence » par les coachs (4 au plus, les plus
    récents) : la version corrigée, avec ce que le coach a changé par rapport à l'IA. C'est ainsi
    que l'outil s'aligne sur la méthode des coachs (cahier des charges, section 6).
    Depuis le 24/11/2026, le TEXTE écrit par le coach est transmis mot pour mot (retour au format
    coach, ou analyse globale réécrite dans l'ancien format) : avant, seuls les notes et les titres
    arrivaient à l'IA, qui apprenait donc de ses propres phrases (« pas assez humain », Sabrina)."""
    blocs = []
    for k, x in enumerate(exemples or [], 1):
        coach, ia = x.get("analyse_coach") or {}, x.get("analyse_ia") or {}
        notes_ia = {e.get("code"): e.get("note") for e in ia.get("etapes") or []}
        lignes = [f"## Exemple {k} · note finale validée par le coach : {round(float(x.get('note_finale') or 0))}/100"
                  + (f" (l'IA avait proposé {round(float(x.get('note_ia') or 0))})" if x.get("note_ia") is not None and x.get("note_ia") != x.get("note_finale") else "")]
        for e in coach.get("etapes") or []:
            avant = notes_ia.get(e.get("code"))
            corrige = f" (l'IA avait mis {avant}/10, le coach a corrigé)" if avant is not None and avant != e.get("note") else ""
            lignes.append(f"- {e.get('code')} {e.get('nom', '')} : {e.get('note')}/10{corrige}. {e.get('justification', '')}")
        if coach.get("retour"):
            lignes.append("### Le retour envoyé à l'élève, mot pour mot (ton, longueur et formulations à reproduire)")
            lignes.append(texte_retour(coach["retour"]))
            blocs.append("\n".join(lignes))
            continue
        texte_coach = (coach.get("analyse_globale") or "").strip()
        if texte_coach and texte_coach != (ia.get("analyse_globale") or "").strip():
            lignes.append("### Retour écrit par le coach lui-même, mot pour mot (ton et formulations à reproduire)")
            lignes.append(texte_coach)
        gardes = [a for a in coach.get("axes") or [] if not a.get("retire")]
        retires = [a for a in coach.get("axes") or [] if a.get("retire")]
        if gardes:
            lignes.append("Axes retenus par le coach : " + " ; ".join(f"{a.get('titre')} (à dire : {a.get('formulation_ideale')})" for a in gardes))
        if retires:
            lignes.append("Axes RETIRÉS par le coach (jugés inutiles ou trop exigeants) : " + " ; ".join(a.get("titre", "") for a in retires))
        forts = [p.get("titre") for p in coach.get("points_forts") or [] if not p.get("retire")]
        if forts:
            lignes.append("Points forts retenus : " + " ; ".join(forts))
        if (coach.get("conseil_prioritaire") or {}).get("texte"):
            lignes.append("Conseil prioritaire validé : " + coach["conseil_prioritaire"]["texte"])
        blocs.append("\n".join(lignes))
    if not blocs:
        return ""
    return ("# Exemples de référence validés par les coachs\n"
            "Voici des retours que les coachs ont validés comme modèles, avec leurs corrections. Aligne ta façon de noter, "
            "ton niveau d'exigence, ton ton et ta façon d'écrire sur eux. Ne recopie pas leur contenu : l'appel à analyser est différent.\n\n"
            + "\n\n".join(blocs) + "\n\n")


def _cas_liste(p):
    if p.get("absent"):
        return " (seulement si le prospect a dit qu'il ne pourra pas être présent)"
    if p.get("presence"):
        return " (seulement si le prospect sera présent)"
    return ""


def points_applicables(g, absent):
    """Les points d'une liste qui comptent : un prospect absent à la conférence n'a pas besoin du
    Zoom, du lien ou de l'horaire, mais du replay (décision 4 de Sabrina, 24/11/2026)."""
    return [(k, p) for k, p in enumerate(g["liste"], 1) if not (p.get("presence") if absent else p.get("absent"))]


def listes_a_cocher(grille):
    """Les étapes notées par une liste (consigne + forme JSON attendue), ou ("", "")."""
    etapes = [g for g in grille if g.get("liste")]
    if not etapes:
        return "", ""
    blocs = []
    for g in etapes:
        lignes = "\n".join(f"{k}. {p.get('detail') or p.get('court')}" + _cas_liste(p) for k, p in enumerate(g["liste"], 1))
        blocs.append(f"# Liste à cocher : étape {g['code']} ({g.get('nom', '')})\n{lignes}")
    consigne = ("\n\n".join(blocs) + "\nPour CHAQUE point numéroté, indique dans « listes » : fait = oui (dit clairement), partiel "
                "(abordé mais incomplet ou inexact) ou non (absent), avec le tour et une citation mot pour mot si oui ou partiel. "
                "La note de ces étapes est calculée à partir de cette liste : mets 0 dans leur « note ».\n")
    forme = ' "listes": [' + ", ".join(
        f'{{"code":"{g["code"]}","points":[{{"n":1,"fait":"oui|partiel|non","tour":0,"citation":""}}]}}' for g in etapes) + "],\n"
    return consigne, forme


def noter_liste(g, donnees, ok, absent=False):
    """Note d'une étape à liste : points faits (un partiel compte pour moitié) → barème du référentiel.
    Seuls les points applicables comptent (prospect présent ou absent) ; le barème, écrit pour la
    liste complète d'un prospect présent, s'applique à proportion."""
    recus = {}
    for p in (donnees or {}).get("points") or []:
        try:
            recus[int(p.get("n"))] = p
        except (TypeError, ValueError):
            continue
    applicables = points_applicables(g, absent)
    base = len(points_applicables(g, False)) or 1
    points, score = [], 0.0
    for k, item in applicables:
        p = dict(recus.get(k) or {})
        fait = str(p.get("fait") or "non").strip().lower()
        fait = fait if fait in ("oui", "partiel", "non") else "non"
        if fait != "non" and not ok(p, "liste " + g["code"]):
            p["citation"] = ""
        score += {"oui": 1.0, "partiel": 0.5, "non": 0.0}[fait]
        points.append({"n": k, "libelle": item.get("court") or item.get("detail"), "fait": fait,
                       "tour": p.get("tour"), "citation": p.get("citation") or "", "horodatage": p.get("horodatage")})
    rapporte = score * base / (len(applicables) or 1)
    note = 0.0
    for seuil, valeur in sorted(g.get("bareme") or [], key=lambda b: -b[0]):
        if rapporte >= seuil - 1e-9:
            note = float(valeur)
            break
    nombre = (f"{score:g}").replace(".", ",")
    manque = [p["libelle"] for p in points if p["fait"] == "non"]
    partiels = [p["libelle"] for p in points if p["fait"] == "partiel"]
    texte = f"{nombre} explication{'s' if score > 1 else ''} sur {len(points)} donnée{'s' if score > 1 else ''} au prospect."
    if absent:
        replay = any(p.get("absent") for p in g["liste"])
        texte = ("Prospect absent à la conférence : " + ("le replay remplace le Zoom, le lien et l'horaire. " if replay
                 else "le lien et l'horaire ne comptent pas. ") + texte)
    if manque:
        texte += " Il manquait : " + ", ".join(manque) + "."
    if partiels:
        texte += " À compléter : " + ", ".join(partiels) + "."
    return note, points, texte


def format_coach(ctx):
    return (ctx.get("referentiel") or {}).get("format") == "coach"


def consigne_analyse(ctx, tours, mesures):
    ref = ctx["referentiel"]
    if format_coach(ctx):
        return consigne_coach(ctx, tours, mesures)
    codes = ", ".join(e["code"] for e in ref["grille"])
    listes, forme_listes = listes_a_cocher(ref["grille"])
    transcript = "\n".join(f"T{t['n']} [{mmss(t['t0'])}] {t['loc']} : {t['texte']}" for t in tours)
    silences = "; ".join(f"T{q['tour']} {q['silence_s']} s" for q in mesures["questions_setter"]) or "aucune question mesurée"
    return f"""Tu es l'outil d'analyse d'appels d'AL BARAKA. Tu produis le BROUILLON de retour qu'un coach validera avant qu'il n'arrive à l'élève.
Type d'appel déclaré : {ctx['type_appel']}. Le SETTER est l'élève évalué ({ctx.get('eleve') or "l'élève"}). Le PROSPECT est la personne appelée.

{ref['contenu']}

{listes}
{exemples_de_reference(ctx.get('exemples'))}# Mesures calculées par le code
Durée totale : {mmss(mesures['duree_s'])}. Temps de parole mesuré : setter {mesures['parole_s']['SETTER']} s ({mesures['part_setter_pct']} %), prospect {mesures['parole_s']['PROSPECT']} s ({mesures['part_prospect_pct']} %). La transcription automatique rate une partie des réponses très courtes du prospect : la part réelle du setter est un peu plus basse que la mesure.
Silences entre la fin d'une question du setter et la réponse du prospect : {silences}

# Transcription (voix séparées automatiquement, numéros de tour T1…)
{transcript}

Réponds UNIQUEMENT avec un objet JSON valide de cette forme (toutes les étapes {codes} ; toutes les règles R1 à R7). Tutoie l'élève. Dans tes textes, écris toujours « Salamou ‘alaykoum » en entier, jamais « Salam » ni « Salem » ; seules les citations de la transcription restent mot pour mot. N'écris AUCUNE note globale chiffrée (sur 100) dans les textes : la note est calculée et affichée à part. Les textes sont lus par l'élève : ne parle jamais du « code », des mesures automatiques ni de l'IA. Les citations sont copiées MOT POUR MOT depuis la transcription. Dans les valeurs texte, n'utilise jamais le caractère " (guillemet droit) : utilise « ».
{SCHEMA.replace(' "analyse_globale"', forme_listes + ' "analyse_globale"', 1)}"""


STATUTS_AXE = ("corrige", "en_progres", "non_corrige", "non_observable")
FORME_SUIVI = ' "suivi_axes": [{"axe":"","statut":"corrige|en_progres|non_corrige|non_observable","constat":"","tour":0,"citation":""}],\n'


def suivi_des_axes(ctx):
    """Les priorités données à l'élève dans son dernier retour (cahier du 07/11/2026, section 4) :
    l'IA dit au coach si elles sont corrigées dans cet appel. Renvoie (section de consigne, forme JSON)."""
    priorites = [str(x).strip() for x in ((ctx.get("axes_precedents") or {}).get("priorites") or []) if str(x or "").strip()]
    if not priorites:
        return "", ""
    liste = "\n".join(f"{i}. {x}" for i, x in enumerate(priorites, 1))
    return f"""# Suivi : les priorités données à l'élève dans son dernier retour
{liste}

Dans « suivi_axes », pour CHACUNE de ces priorités, dans le même ordre et avec son texte recopié dans « axe » :
- « statut » : "corrige" (il le fait bien dans cet appel), "en_progres" (mieux, mais pas encore acquis), "non_corrige" (le même défaut revient) ou "non_observable" (l'appel ne permettait pas de le voir) ;
- « constat » : une phrase pour le coach, qui dit ce qu'on observe dans cet appel ;
- « tour » et « citation » : le passage qui le montre (laisse vide si non observable).
Ce suivi est lu par le coach, pas par l'élève. Un défaut qui revient a aussi sa place dans « points » du retour.
Si une priorité (ou une partie) suit une ancienne règle que le référentiel ne demande plus (l'ordre des questions, clôturer faute de budget, le soutien de la famille d'une personne non mariée, inviter le conjoint de quelqu'un qui décide seul), ne la reproche pas : juge seulement ce qui reste valable. S'il ne reste rien, mets "non_observable" avec le constat « Règle changée depuis ce retour. », et n'en fais ni un point ni une priorité.

""", FORME_SUIVI


FORME_RECURRENTE = ' "erreur_recurrente": {"titre":"","retours":[1],"constat":"","formulation":"","tour":0,"citation":""},\n'


def retours_precedents(ctx):
    """Les derniers retours de l'élève qui disent quelque chose, du plus récent au plus ancien."""
    return [r for r in ctx.get("retours_precedents") or [] if r.get("points") or r.get("priorites")]


def erreur_qui_revient(ctx):
    """L'erreur la plus fréquente des derniers retours, toujours pas corrigée (Sabrina, 24/12/2026) :
    l'élève la voit dans son retour. L'IA dit dans QUELS retours elle était déjà relevée, le code
    compte. Renvoie (section de consigne, forme JSON)."""
    precedents = retours_precedents(ctx)
    if not precedents:
        return "", ""
    lignes = []
    for i, r in enumerate(precedents, 1):
        lignes.append(f"## Retour {i}" + (" (le plus récent)" if i == 1 else ""))
        lignes += [f"- Point : {x}" for x in r.get("points") or []] + [f"- Priorité : {x}" for x in r.get("priorites") or []]
    liste = "\n".join(lignes)
    return f"""# Les derniers retours de l'élève
{liste}

Dans « erreur_recurrente », donne L'ERREUR QUI REVIENT LE PLUS SOUVENT dans ces retours ET qui n'est toujours pas corrigée dans l'appel analysé :
- compare le fond, pas les mots : « Laisse parler le prospect » et « Moins de monologues » sont la même erreur ;
- « retours » : les numéros de TOUS les retours ci-dessus où cette erreur précise était déjà relevée, et seulement ceux-là ;
- « titre » : l'erreur en quelques mots, sans numéro ; « constat » : une phrase adressée à l'élève qui dit ce qu'il a encore fait dans cet appel ; « formulation » : la phrase exacte à dire la prochaine fois (ou chaîne vide) ; « tour » et « citation » : le passage de cet appel (vide si l'erreur est un oubli) ;
- si plusieurs erreurs reviennent autant, prends la plus gênante pour l'appel ; si aucune ne revient dans cet appel, mets null ;
- ne retiens jamais une remarque qui suit une ancienne règle (l'ordre des questions, clôturer faute de budget, le soutien de la famille d'une personne non mariée, inviter le conjoint de quelqu'un qui décide seul).
Elle garde aussi sa place dans « points » du retour. N'y écris pas combien de fois elle est revenue.

""", FORME_RECURRENTE


def verifier_recurrente(o, nombre):
    """Garde l'erreur qui revient seulement si elle cite de vrais retours précédents ; le compte vient d'ici."""
    if not isinstance(o, dict) or not str(o.get("titre") or "").strip():
        return None
    numeros = set()
    for x in o.get("retours") if isinstance(o.get("retours"), list) else []:
        try:
            numeros.add(int(x))
        except (TypeError, ValueError):
            continue
    fois = len([n for n in numeros if 1 <= n <= nombre])
    if not fois:
        return None
    texte = {c: str(o.get(c) or "").strip() for c in ("titre", "constat", "formulation", "citation")}
    texte["formulation"] = re.sub(r"^(👉\s*)+", "", texte["formulation"]).strip()
    return {**texte, "tour": o.get("tour"), "fois": fois, "sur": nombre}


def consigne_coach(ctx, tours, mesures):
    ref = ctx["referentiel"]
    suivi, forme_suivi = suivi_des_axes(ctx)
    recurrente, forme_recurrente = erreur_qui_revient(ctx)
    codes = ", ".join(e["code"] for e in ref["grille"])
    listes, forme_listes = listes_a_cocher(ref["grille"])
    transcript = "\n".join(f"T{t['n']} [{mmss(t['t0'])}] {t['loc']} : {t['texte']}" for t in tours)
    blancs = "; ".join(f"T{a['n']} : {round(b['t0'] - a['t1'], 1)} s de blanc après « {a['texte'][-80:]} »"
                       for a, b in zip(tours, tours[1:]) if a["loc"] == "SETTER" and b["t0"] - a["t1"] >= 3) or "aucun"
    return f"""Tu es l'outil d'analyse d'appels d'AL BARAKA. Tu rédiges le BROUILLON du retour qu'un coach validera, puis enverra à l'élève ({ctx.get('eleve') or "l'élève"}).
Type d'appel déclaré : {ctx['type_appel']}. Le SETTER est l'élève évalué. Le PROSPECT est la personne appelée.

{ref['contenu']}

{listes}
{exemples_de_reference(ctx.get('exemples'))}{suivi}{recurrente}# Mesures
Durée totale : {mmss(mesures['duree_s'])}. Part de parole du setter : {mesures['part_setter_pct']} % (la transcription rate une partie des réponses très courtes du prospect).
Blancs de 3 s ou plus après une phrase du setter : {blancs}

# Transcription (voix séparées automatiquement, numéros de tour T1…)
{transcript}

{CONSIGNE_COACH}
Réponds UNIQUEMENT avec un objet JSON valide de cette forme (toutes les étapes {codes}). Dans tes textes, écris toujours « Salamou ‘alaykoum » en entier, jamais « Salam » ni « Salem » ; écris « AL BARAKA ». Les citations sont copiées MOT POUR MOT depuis la transcription. Dans les valeurs texte, n'utilise jamais le caractère " (guillemet droit) : utilise « ».
{SCHEMA_COACH.replace(' "retour"', forme_listes + forme_suivi + forme_recurrente + ' "retour"', 1)}"""


def analyser(ctx, tours, mesures, essais=3):
    # Banc d'essai du 12/11/2026 : la réflexion du modèle dépasse son budget (11 000 à 14 000 jetons
    # pour 3 000 demandés) et partage le plafond avec la réponse ; à 24 000, un retour sur trois
    # était coupé en plein JSON. Plafond relevé (seuls les jetons utilisés sont payés), et une
    # réponse coupée ou illisible est redemandée au lieu de faire échouer l'analyse.
    consigne = consigne_analyse(ctx, tours, mesures)
    coach = format_coach(ctx)
    modele = ANALYSE_COACH if coach else ANALYSE
    for k in range(essais):
        d = openrouter("/chat/completions", {
            "model": modele, "temperature": 0.3 if coach else 0.2, "max_tokens": 48000,
            "reasoning": {"max_tokens": 6000 if coach else 3000},
            "messages": [{"role": "user", "content": consigne}], "usage": {"include": True}}, delai=600)
        noter_cout(modele, [d], "analyse")
        try:
            if d["choices"][0].get("finish_reason") == "length":
                raise ValueError("réponse coupée")
            return objet_json(d["choices"][0]["message"]["content"])
        except ValueError:  # json.JSONDecodeError en est une
            if k == essais - 1:
                raise ValueError("L'analyse n'a pas pu être lue. Relance-la.")
            print(f"réponse coupée ou illisible (essai {k + 1}), nouvel essai", flush=True)


# ---------------------------------------------------------------- 5. vérification et note
def n_citation(s):
    s = unicodedata.normalize("NFC", s or "").replace("’", "'").lower()
    return re.sub(r"\s+", " ", re.sub(r"[«»\"…]|\.\.\.", "", s)).strip(" .,?!")


def verifier(analyse, tours, ctx, mesures):
    par_n = {t["n"]: t for t in tours}
    retirees = []

    def ok(o, ou):
        c = o.get("citation") if "citation" in o else o.get("texte")
        if not c:
            return True
        t = o.get("tour")
        if t in par_n and n_citation(c) in n_citation(par_n[t]["texte"]):
            o["horodatage"] = par_n[t]["t0"]
            return True
        for n, x in par_n.items():
            if n_citation(c) in n_citation(x["texte"]):
                o["tour"], o["horodatage"] = n, x["t0"]
                return True
        retirees.append({"ou": ou, "tour": t, "citation": c})
        return False

    coach = format_coach(ctx)
    if coach:
        # les champs de l'ancien format restent présents (vides) : l'écran du coach les lit
        for cle in ("regles", "mots_faiblesse", "objections", "points_forts", "axes"):
            analyse[cle] = []
        analyse.update({"analyse_globale": "", "conseil_prioritaire": {"etape": "", "texte": ""}, "encouragement": ""})
        r = analyse.get("retour") if isinstance(analyse.get("retour"), dict) else {}
        pp = r.get("point_principal")
        r["point_principal"] = pp if isinstance(pp, dict) and (pp.get("titre") or "").strip() else None
        r["verdict"] = (r.get("verdict") or "").strip()
        r["reussites"] = [{"texte": (x.get("texte") if isinstance(x, dict) else str(x or "")).strip()}
                          for x in r.get("reussites") or [] if (x.get("texte") if isinstance(x, dict) else x)]
        r["points"] = [p for p in r.get("points") or [] if isinstance(p, dict) and (p.get("titre") or p.get("constat"))]
        for p in r["points"]:
            p["moins_grave"] = bool(p.get("moins_grave"))
            for c in ("titre", "constat", "formulation", "suite"):
                p[c] = (p.get(c) or "").strip()
            # le 👉 est ajouté à l'affichage : l'IA l'écrit parfois elle-même (essai du 24/11)
            p["formulation"] = re.sub(r"^(👉\s*)+", "", p["formulation"]).strip()
        r["priorites"] = [str(x).strip() for x in r.get("priorites") or [] if str(x or "").strip()][:3]
        # l'erreur qui revient fait partie du retour que le coach corrige et que l'élève lit
        r["erreur_recurrente"] = verifier_recurrente(analyse.pop("erreur_recurrente", None), len(retours_precedents(ctx)))
        if r["erreur_recurrente"] and not ok(r["erreur_recurrente"], "erreur_recurrente"):
            r["erreur_recurrente"]["citation"] = ""
        analyse["retour"] = r
        # la part de parole mesurée, pour l'écran du coach et le message de l'élève
        analyse["temps_parole"] = {"setter": mesures["part_setter_pct"], "prospect": mesures["part_prospect_pct"]}
    for cle in ("erreurs_critiques", "regles", "mots_faiblesse", "objections", "points_forts", "axes"):
        for o in analyse.get(cle) or []:
            if not ok(o, cle):
                o["citation"] = ""
    for o in (analyse.get("retour") or {}).get("points") or []:
        if not ok(o, "retour"):
            o["citation"] = ""
    # suivi des priorités du dernier retour : seulement s'il y en avait, avec des statuts connus
    attendus = (ctx.get("axes_precedents") or {}).get("priorites") or []
    suivi = []
    for o in (analyse.get("suivi_axes") or []) if attendus else []:
        if not isinstance(o, dict) or not str(o.get("axe") or "").strip():
            continue
        o["axe"], o["constat"] = str(o["axe"]).strip(), str(o.get("constat") or "").strip()
        o["statut"] = o.get("statut") if o.get("statut") in STATUTS_AXE else "non_observable"
        if not ok(o, "suivi"):
            o["citation"] = ""
        suivi.append(o)
    analyse["suivi_axes"] = suivi[:len(attendus)]
    analyse["_axes_de"] = (ctx.get("axes_precedents") or {}).get("appel_id") if attendus else None
    analyse["mots_faiblesse"] = [o for o in analyse.get("mots_faiblesse") or [] if o.get("citation")]
    for e in analyse.get("etapes") or []:
        e["citations"] = [c for c in e.get("citations") or [] if ok(c, "etape " + str(e.get("code")))]

    # la note est calculée ici, avec les poids de la grille : jamais par l'IA
    ref = ctx["referentiel"]
    poids = {g["code"]: g for g in ref["grille"]}
    etapes = {e.get("code"): e for e in analyse.get("etapes") or []}
    analyse["etapes"] = [{**etapes.get(g["code"], {"code": g["code"], "note": 0, "justification": "Étape non évaluée.", "citations": []}),
                          "nom": g.get("nom") or etapes.get(g["code"], {}).get("nom", ""), "poids": g["poids"]}
                         for g in ref["grille"]]
    for e in analyse["etapes"]:
        e["note"] = max(0.0, min(10.0, float(e.get("note") or 0)))
        # étape qui n'a pas eu lieu (roleplay arrêté avant) : hors de la note ; jamais pour une étape à liste
        e["non_jouee"] = bool(e.get("non_jouee")) and coach and not poids[e["code"]].get("liste")
        if e["non_jouee"]:
            e["note"], e["justification"] = 0.0, (e.get("justification") or "").strip() or "Étape non jouée dans cet appel."
    # étapes à liste (fin d'appel) : la note vient des points cochés, jamais de l'IA
    recues = {l.get("code"): l for l in analyse.get("listes") or [] if isinstance(l, dict)}
    absent = bool(analyse.get("prospect_absent"))
    analyse["prospect_absent"] = absent
    for e in analyse["etapes"]:
        g = poids[e["code"]]
        if g.get("liste"):
            e["note"], e["liste"], e["justification"] = noter_liste(g, recues.get(e["code"]), ok, absent)
    analyse.pop("listes", None)
    # la note porte sur les étapes jouées : leurs poids sont ramenés à 100
    poids_joues = sum(e["poids"] for e in analyse["etapes"] if not e["non_jouee"])
    note_etapes = sum(e["note"] * e["poids"] for e in analyse["etapes"] if not e["non_jouee"]) * 10 / poids_joues if poids_joues else 0.0
    informe = bool(ctx.get("prospect_informe")) or bool(analyse.get("prospect_informe"))
    penalite = 0 if informe else float(ref.get("penalite_enregistrement") or 0)
    duree = mesures["duree_s"]
    alerte = None
    # depuis le 23/12/2026, un prospect sans budget est quand même invité : clore pour cette raison
    # n'excuse plus un appel trop court (Sabrina, validé par Sidali)
    analyse["clos_sans_budget"] = bool(analyse.get("clos_sans_budget"))
    if ref.get("duree_min_s") and duree < ref["duree_min_s"]:
        alerte = f"Appel de {mmss(duree).replace(':', ' min ')} : trop court (norme {ref['duree_min_s'] // 60} à {ref['duree_max_s'] // 60} min)"
    elif ref.get("duree_max_s") and duree > ref["duree_max_s"]:
        alerte = f"Appel de {int(duree // 60)} min : trop long (norme {ref['duree_min_s'] // 60} à {ref['duree_max_s'] // 60} min)"
    analyse.update({"note_etapes": round(note_etapes, 1), "penalite": penalite, "prospect_informe": informe,
                    "note_globale": round(max(0.0, note_etapes - penalite), 1), "alerte_duree": alerte,
                    "_verif": {"citations_retirees": retirees}, "_modele": ANALYSE_COACH if coach else ANALYSE,
                    "_exemples": [x.get("id") for x in ctx.get("exemples") or []]})
    return analyse


# ---------------------------------------------------------------- orchestration
def eteindre():
    if os.environ.get("STOP_URL"):
        try:
            _http(os.environ["STOP_URL"], b"{}", methode="POST",
                  entetes={"Authorization": f"Bearer {os.environ['STOP_TOKEN']}", "Content-Type": "application/json"})
        except Exception as e:  # la machine s'arrêtera de toute façon à son délai
            print("arrêt impossible :", e, flush=True)


def main():
    os.makedirs(DOSSIER, exist_ok=True)
    # « transcription » : l'élève vient d'envoyer son appel. On prépare le texte pour le coach et on
    # s'arrête là : l'analyse n'est lancée que par le coach (pas besoin de grille à ce stade).
    ctx = {} if MODE == "transcription" else rpc("appel_job_contexte", p_id=APPEL, p_jeton=JETON)
    if MODE == "analyse" and ctx.get("transcription"):
        tours, duree = ctx["transcription"]["tours"], float(ctx.get("duree_s") or 0)
    else:
        etape("reception")
        source = f"{DOSSIER}/source"
        with urllib.request.urlopen(LIENS["source"], timeout=600) as rep, open(source, "wb") as f:
            while bloc := rep.read(1 << 20):
                f.write(bloc)
        duree, wav, mp3 = preparer_son(source)
        # l'audio léger que le coach réécoute dans la page de validation
        with open(mp3, "rb") as f:
            _http(LIENS["audio"], f.read(), methode="PUT", entetes={"Content-Type": "audio/mpeg", "x-upsert": "true"}, delai=600)
        etape("transcription")
        deux = transcrire_deux_canaux(source) if LIENS.get("capture") == "visio" and nombre_de_canaux(source) == 2 else None
        if deux:
            tours, nb_mots = deux
            etape("voix")
        else:
            mots, segments = transcrire(wav)
            etape("voix")
            tours, nb_mots = recaler(separer_voix(mp3, segments, duree), mots), len(mots)
        rpc("appel_job_transcription", p_id=APPEL, p_jeton=JETON, p_transcription={"tours": tours, "mots": nb_mots},
            p_duree=round(duree, 1), p_audio_path=LIENS.get("audio_path"))
    if MODE == "transcription":
        rpc("appel_job_transcrit", p_id=APPEL, p_jeton=JETON)
        return
    etape("analyse")
    tours = avec_voix(tours, ctx.get("voix_inversees"))
    mesures = mesurer(tours, duree)
    analyse = verifier(analyser(ctx, tours, mesures), tours, ctx, mesures)
    rpc("appel_job_terminer", p_id=APPEL, p_jeton=JETON, p_analyse=analyse, p_mesures=mesures,
        p_note=analyse["note_globale"], p_version=ctx["referentiel"]["version"])


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        traceback.print_exc()
        message = str(e) if isinstance(e, (ValueError, ServiceIA)) else "L'analyse a échoué. Relance-la, ou préviens l'équipe si ça recommence."
        try:
            rpc("appel_job_erreur", p_id=APPEL, p_jeton=JETON, p_message=message,
                p_detail=e.detail if isinstance(e, ServiceIA) else None)
        except Exception:
            traceback.print_exc()
    finally:
        eteindre()
