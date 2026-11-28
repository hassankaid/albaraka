// Champ téléphone du module « tunnels » (pop-in d'inscription).
//
// 28/11/2026 : même champ que le calendrier de réservation
// (@/components/TelephoneInternational) — liste de pays cherchable avec les
// vrais drapeaux, saisie au format du pays, 0 initial accepté ou non.
// Tunnels pub : seuls les pays de la zone ciblée sont proposés (France,
// Belgique, Suisse, Luxembourg — 27/11/2026). Un numéro d'un autre pays tapé
// à la main est refusé à la validation (zoneDuTelephone).
import TelephoneInternational, { isValidPhoneNumber } from "@/components/TelephoneInternational";
import { PAYS_ZONE } from "@/lib/zoneLead";

export { isValidPhoneNumber };

interface Props {
  value: string | undefined;
  onChange: (v: string | undefined) => void;
}

export default function PhoneField({ value, onChange }: Props) {
  return <TelephoneInternational value={value} onChange={onChange} pays={[...PAYS_ZONE]} libelle="Tél." />;
}
