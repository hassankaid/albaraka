// Champ téléphone international pour les pages publiques claires (28/11/2026,
// demande de Hassan sur le calendrier de réservation) :
//   - liste des pays CHERCHABLE (nom avec ou sans accents, code pays, indicatif
//     « +212 »), vrais drapeaux, pays les plus fréquents en tête ;
//   - saisie au format du pays choisi (espaces au bon endroit, nombre de
//     chiffres limité) ; le 0 du début est accepté ou non : « 06 12 34 56 78 »
//     et « 6 12 34 56 78 » donnent tous deux +33612345678 ;
//   - un numéro collé avec son indicatif (+41…) bascule tout seul sur le bon pays ;
//   - exemple de numéro du pays en indication.
// La valeur rendue est au format E.164 (ou undefined) ; la validité se vérifie
// avec isValidPhoneNumber, réexporté ici.
import { forwardRef, useEffect, useMemo, useRef, useState } from "react";
import PhoneInput, { getCountryCallingCode, isValidPhoneNumber, type Country } from "react-phone-number-input";
import flags from "react-phone-number-input/flags";
import frLocale from "react-phone-number-input/locale/fr.json";
import "react-phone-number-input/style.css";
import { getExampleNumber } from "libphonenumber-js";
import examples from "libphonenumber-js/mobile/examples";

export { isValidPhoneNumber };

const FAVORIS: Country[] = ["FR", "BE", "CH", "LU", "MA", "DZ", "TN", "CA"];
const sansAccents = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

function Drapeau({ pays, label }: { pays: Country; label?: string }) {
  const F = flags[pays];
  return <span className="tel-drapeau">{F ? <F title={label ?? pays} /> : null}</span>;
}

type Option = { value?: Country; label: string; divider?: boolean };
type SelectProps = { value?: Country; onChange: (c?: Country) => void; options: Option[]; disabled?: boolean; readOnly?: boolean };

function SelectPays({ value, onChange, options, disabled, readOnly }: SelectProps) {
  const [ouvert, setOuvert] = useState(false);
  const [q, setQ] = useState("");
  const [actif, setActif] = useState(0);
  const racine = useRef<HTMLDivElement>(null);
  const recherche = useRef<HTMLInputElement>(null);
  const liste = useRef<HTMLDivElement>(null);
  const bouton = useRef<HTMLButtonElement>(null);

  const pays = useMemo(() => options.filter((o): o is Option & { value: Country } => !!o.value && !o.divider), [options]);
  const resultats = useMemo(() => {
    const n = sansAccents(q.trim()).replace(/^\+/, "");
    if (!n) {
      const fav = FAVORIS.map((c) => pays.find((p) => p.value === c)).filter(Boolean) as typeof pays;
      return { fav, autres: pays.filter((p) => !FAVORIS.includes(p.value)) };
    }
    const chiffres = /^\d+$/.test(n.replace(/\s/g, ""));
    const r = pays.filter((p) => chiffres
      ? getCountryCallingCode(p.value).startsWith(n.replace(/\s/g, ""))
      : sansAccents(p.label).includes(n) || p.value.toLowerCase() === n);
    return { fav: [] as typeof pays, autres: r };
  }, [q, pays]);
  const aplat = useMemo(() => [...resultats.fav, ...resultats.autres], [resultats]);

  useEffect(() => { setActif(0); }, [q]);
  useEffect(() => {
    if (!ouvert) return;
    setQ("");
    const i = Math.max(0, [...resultats.fav, ...resultats.autres].findIndex((p) => p.value === value));
    setActif(i);
    const dehors = (e: MouseEvent) => { if (!racine.current?.contains(e.target as Node)) setOuvert(false); };
    document.addEventListener("mousedown", dehors);
    return () => document.removeEventListener("mousedown", dehors);
  }, [ouvert]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    liste.current?.querySelector<HTMLElement>(`[data-i="${actif}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [actif, ouvert]);

  const choisir = (c: Country) => { onChange(c); setOuvert(false); };
  const clavier = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActif((a) => Math.min(aplat.length - 1, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActif((a) => Math.max(0, a - 1)); }
    else if (e.key === "Enter") { e.preventDefault(); if (aplat[actif]) choisir(aplat[actif].value); }
    else if (e.key === "Escape") { e.preventDefault(); setOuvert(false); bouton.current?.focus(); }
  };
  const ligne = (p: Option & { value: Country }, i: number) => (
    <button
      key={p.value} type="button" role="option" aria-selected={p.value === value} data-i={i}
      className={`tel-option${i === actif ? " tel-option--actif" : ""}${p.value === value ? " tel-option--choisi" : ""}`}
      onMouseEnter={() => setActif(i)} onClick={() => choisir(p.value)}
    >
      <Drapeau pays={p.value} label={p.label} />
      <span className="tel-nom">{p.label}</span>
      <span className="tel-code">+{getCountryCallingCode(p.value)}</span>
    </button>
  );

  return (
    <div ref={racine} className="tel-select">
      <button
        ref={bouton} type="button" className="tel-pays" disabled={disabled || readOnly}
        aria-haspopup="listbox" aria-expanded={ouvert} aria-label={`Pays : ${pays.find((p) => p.value === value)?.label ?? "choisir"}`}
        onClick={() => setOuvert((o) => !o)}
      >
        {value ? <Drapeau pays={value} /> : <span className="tel-drapeau" />}
        {value && <span>+{getCountryCallingCode(value)}</span>}
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
      </button>
      {ouvert && (
        <div className="tel-liste">
          <div className="tel-recherche">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            <input ref={recherche} autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={clavier} placeholder="Pays ou indicatif (+33…)" aria-label="Rechercher un pays" />
          </div>
          <div ref={liste} className="tel-options" role="listbox">
            {resultats.fav.map((p, i) => ligne(p, i))}
            {!!resultats.fav.length && <div className="tel-sep" />}
            {resultats.autres.map((p, i) => ligne(p, i + resultats.fav.length))}
            {!aplat.length && <div className="tel-vide">Aucun pays trouvé.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

type Props = {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
  /** Pays proposés (par défaut : tous). */
  pays?: Country[];
  defaultCountry?: Country;
  id?: string;
  /** Bordure rouge (numéro refusé à la validation). */
  erreur?: boolean;
  /** Formulaires sans intitulé au-dessus des champs : nommer le champ dans l'indication. */
  libelle?: string;
};

export default function TelephoneInternational({ value, onChange, pays, defaultCountry = "FR", id, erreur, libelle }: Props) {
  const [courant, setCourant] = useState<Country | undefined>(defaultCountry);
  const exemple = useMemo(() => {
    try { return courant ? getExampleNumber(courant, examples)?.formatNational() ?? "" : ""; } catch { return ""; }
  }, [courant]);
  // Pays où les numéros nationaux commencent par 0 (France, Belgique, Suisse,
  // Maroc…) : si le prospect tape « 6 12 34… » sans le 0, on l'ajoute pour que
  // le numéro s'affiche au format habituel « 06 12 34 56 78 ». Même valeur au bout.
  const prefixe = useRef("");
  prefixe.current = exemple.startsWith("0") ? "0" : "";
  const Champ = useMemo(() => forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(function Champ(props, ref) {
    return (
      <input
        {...props}
        ref={ref}
        onChange={(e) => {
          const v = e.target.value.trimStart();
          if (prefixe.current && /^[1-9]/.test(v)) e.target.value = prefixe.current + v;
          props.onChange?.(e);
        }}
      />
    );
  }), []);
  return (
    <div className={`tel-int${erreur ? " tel-int--erreur" : ""}`}>
      <style>{CSS}</style>
      <PhoneInput
        defaultCountry={defaultCountry}
        countries={pays}
        addInternationalOption={false}
        limitMaxLength
        labels={frLocale}
        value={value}
        onChange={onChange}
        onCountryChange={setCourant}
        countrySelectComponent={SelectPays}
        inputComponent={Champ}
        placeholder={libelle ? (exemple ? `${libelle} : ${exemple}` : libelle) : exemple ? `Ex : ${exemple}` : "Numéro de téléphone"}
        numberInputProps={{ id, autoComplete: "tel-national" }}
      />
    </div>
  );
}

const CSS = `
.tel-int{position:relative;width:100%;font-family:inherit}
.tel-int .PhoneInput{display:flex;align-items:stretch;gap:0;height:52px;width:100%;padding:0;background:#fff;border:1.5px solid #ECE4D6;border-radius:12px;box-shadow:none;transition:border-color .15s,box-shadow .15s}
.tel-int .PhoneInput:focus-within{border-color:#C9A04E;box-shadow:0 0 0 3px rgba(201,160,78,.2)}
.tel-int--erreur .PhoneInput{border-color:#D93025}
.tel-int input.PhoneInputInput{flex:1;min-width:0;height:100%;padding:0 10px 0 12px;border:none;outline:none;box-shadow:none;background:transparent!important;color:#1A1206!important;font-size:16px;letter-spacing:.02em;font-family:inherit;font-variant-numeric:tabular-nums}
.tel-int input.PhoneInputInput::placeholder{color:rgba(26,18,6,.38);letter-spacing:0}
.tel-select{display:flex}
.tel-pays{display:flex;align-items:center;gap:7px;height:100%;padding:0 10px 0 12px;border:none;border-right:1.5px solid #ECE4D6;border-radius:11px 0 0 11px;background:transparent;color:#1A1206;font-size:15px;font-weight:600;font-family:inherit;cursor:pointer}
.tel-pays:hover,.tel-pays[aria-expanded=true]{background:#FAF6EE}
.tel-pays svg{color:rgba(26,18,6,.5)}
.tel-drapeau{display:inline-flex;flex:none;width:24px;height:16px;border-radius:3px;overflow:hidden;box-shadow:0 0 0 1px rgba(26,18,6,.1)}
.tel-drapeau svg{width:100%;height:100%;display:block}
.tel-liste{position:absolute;left:0;right:0;top:calc(100% + 6px);z-index:60;background:#fff;border:1px solid #ECE4D6;border-radius:14px;box-shadow:0 18px 50px rgba(26,18,6,.28);overflow:hidden;text-align:left}
.tel-recherche{display:flex;align-items:center;gap:10px;padding:12px 14px;border-bottom:1px solid #ECE4D6;color:rgba(26,18,6,.5)}
.tel-recherche input{flex:1;min-width:0;border:none;outline:none;box-shadow:none;background:transparent!important;color:#1A1206!important;font-size:16px;font-family:inherit;padding:0;height:auto}
.tel-options{max-height:290px;overflow-y:auto;padding:6px}
.tel-option{display:flex;align-items:center;gap:12px;width:100%;padding:10px 10px;border:none;border-radius:9px;background:transparent;color:#1A1206;font-size:15px;font-family:inherit;text-align:left;cursor:pointer}
.tel-option--actif{background:rgba(201,160,78,.14)}
.tel-option--choisi .tel-nom{font-weight:700}
.tel-nom{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.tel-code{color:rgba(26,18,6,.55);font-variant-numeric:tabular-nums}
.tel-sep{height:1px;background:#ECE4D6;margin:6px 6px}
.tel-vide{padding:18px;text-align:center;color:rgba(26,18,6,.55);font-size:14px}
`;
