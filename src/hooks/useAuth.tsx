import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import type { User, Session } from "@supabase/supabase-js";

interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: string;
  phone: string | null;
  is_also_apporteur: boolean | null;
  can_add_instagram_leads: boolean | null;
  can_assign_leads: boolean | null;
  avatar_url: string | null;
  timezone: string | null;
  onboarding_completed: boolean | null;
  collaborateur_level: string | null;
  is_active: boolean;
  is_coach: boolean | null;
  /** Voit la priorité A-D et la note du scoring (11/12/2026), en plus du CEO et de l'agence. */
  voit_scoring?: boolean | null;
  address: string | null;
  postal_code: string | null;
  city: string | null;
  country: string | null;
  siret: string | null;
  bank_rib_url: string | null;
  bank_details: any;
  early_access: boolean | null;
  origin: string | null;
  discord_joined_at: string | null;
  welcome_video_completed_at: string | null;
  // Setter DM (16/11/2026) : relance par message des leads de Lead Setting DM
  is_setter_dm?: boolean | null;
  charte_dm_acceptee_le?: string | null;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  isLoading: boolean;
  /**
   * Phase 5 (19/05/2026) — Nb de contrats client en status='pending_signature'
   * pour l'utilisateur courant. Utilisé par ProtectedRoute pour forcer la
   * signature avant tout accès à la plateforme (clause "accès activé dès la
   * signature", Sidali 19/05/2026).
   */
  unsignedContractsCount: number;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [unsignedContractsCount, setUnsignedContractsCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const navigate = useNavigate();

  const fetchProfile = useCallback(async (userId: string) => {
    // Historique de connexion (contrats v3, 13/11/2026) : preuve que l'accès a été
    // mis à disposition et utilisé. Sans attendre ; la base dédoublonne (30 min).
    void (supabase as unknown as { rpc: (fn: string) => PromiseLike<unknown> })
      .rpc("enregistrer_connexion")
      .then(() => undefined, () => undefined);
    // Profil et contrats en attente lus EN MÊME TEMPS (avant : l'un après
    // l'autre, ce qui retardait l'affichage de chaque ouverture de l'app).
    // Phase 5 — le compte des contrats en attente de signature : RLS garantit
    // qu'il ne voit que les siens (buyer_profile_id = auth.uid()). Si le rôle
    // n'est pas susceptible d'avoir un contrat (CEO, collab pur), count reste
    // 0 → no-op côté ProtectedRoute.
    const [{ data }, contrats] = await Promise.all([
      supabase
        .from("profiles")
        .select("id, email, full_name, role, phone, is_also_apporteur, can_add_instagram_leads, can_assign_leads, avatar_url, timezone, onboarding_completed, collaborateur_level, is_active, is_coach, address, postal_code, city, country, siret, bank_rib_url, bank_details, early_access, origin, discord_joined_at, welcome_video_completed_at, is_setter_dm, charte_dm_acceptee_le, voit_scoring")
        .eq("id", userId)
        .maybeSingle(),
      Promise.resolve(
        supabase
          .from("client_contracts")
          .select("id", { count: "exact", head: true })
          .eq("buyer_profile_id", userId)
          .eq("status", "pending_signature"),
      ).catch(() => ({ count: 0 })),
    ]);
    setProfile(data as unknown as Profile | null);
    setUnsignedContractsCount((contrats as { count: number | null }).count ?? 0);
  }, []);

  useEffect(() => {
    const applySessionFromHashIfPresent = async () => {
      const hash = window.location.hash?.startsWith("#")
        ? window.location.hash.slice(1)
        : "";
      if (!hash) return;

      const params = new URLSearchParams(hash);
      const accessToken = params.get("access_token");
      const refreshToken = params.get("refresh_token");

      if (!accessToken || !refreshToken) return;
      // Lien d'activation (type=recovery) : la bibliothèque ouvre déjà la session depuis le
      // lien ; l'ouvrir une deuxième fois en même temps pouvait la bloquer (panne du 20/10/2026).
      if (params.get("type") === "recovery") return;

      const { error } = await supabase.auth.setSession({
        access_token: accessToken,
        refresh_token: refreshToken,
      });

      if (!error) {
        const cleanUrl = `${window.location.origin}${window.location.pathname}${window.location.search}`;
        window.history.replaceState({}, document.title, cleanUrl);
      }
    };

    // Set up auth listener FIRST
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, newSession) => {
        setSession(newSession);
        setUser(newSession?.user ?? null);

        if (newSession?.user) {
          // Renouvellement du jeton (toutes les heures) : le profil n'a pas
          // changé, inutile de le relire et de redessiner toute l'application.
          if (event === "TOKEN_REFRESHED") return;
          // Use setTimeout to avoid Supabase deadlock
          setTimeout(() => fetchProfile(newSession.user.id), 0);
        } else {
          setProfile(null);
          setUnsignedContractsCount(0);
        }

        if (event === "SIGNED_OUT") {
          navigate("/login");
        }
      }
    );

    // THEN apply hash session if present, then read current session
    applySessionFromHashIfPresent()
      .catch(() => {
        // ignore hash parsing errors and continue with regular session flow
      })
      .finally(() => {
        supabase.auth.getSession().then(({ data: { session: existingSession } }) => {
          setSession(existingSession);
          setUser(existingSession?.user ?? null);
          if (existingSession?.user) {
            fetchProfile(existingSession.user.id).finally(() => setIsLoading(false));
          } else {
            setIsLoading(false);
          }
        });
      });

    return () => subscription.unsubscribe();
  }, [fetchProfile, navigate]);

  const signOut = useCallback(async () => {
    await supabase.auth.signOut();
  }, []);

  return (
    <AuthContext.Provider
      value={{ user, session, profile, isLoading, unsignedContractsCount, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used within AuthProvider");
  return context;
}
