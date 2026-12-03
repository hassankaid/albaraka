import { Outlet, NavLink, useLocation } from "react-router-dom";
import SpaceSwitcher from "./SpaceSwitcher";
import {
  BarChart3, Users, BadgeEuro, Receipt, Settings, Sun, Moon, LogOut, Menu, X,
  ArrowLeftRight, ChevronDown, User, BookOpen, TrendingUp, GraduationCap,
  CalendarDays, Award, Bot, Rocket, FolderDown, Film, Link2, Lock,
} from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { useTheme } from "@/components/ThemeProvider";
import { Suspense, useState } from "react";
import { ChargementPage } from "@/components/ChargementPage";
import { useAuth } from "@/hooks/useAuth";
import { useUserPass } from "@/hooks/useUserPass";
import { useFeatureUnlocks, type FeatureKey } from "@/hooks/useFeatureUnlock";
import { useAccesTunnel } from "@/hooks/useAccesTunnel";
import { useStudioAcces } from "@/hooks/useStudioAcces";
import { NotificationsBell } from "@/components/notifications/NotificationsBell";
import { DiscordButton } from "@/components/DiscordButton";
import { MenuLiensPaiement } from "@/components/MenuLiensPaiement";
import { DriveButton } from "@/components/DriveButton";

interface NavItem {
  title: string;
  path: string;
  icon: React.ElementType;
  passRequired?: boolean;
  /** Masque l'entree tant que la fonctionnalite n'est pas debloquee. */
  featureRequired?: FeatureKey;
}

const workingNavItems: NavItem[] = [
  { title: "Mon Activité", path: "/working/activity", icon: TrendingUp },
  { title: "Mon Organisation", path: "/working/organisation", icon: CalendarDays },
  // Personal Brand désactivé pour tout le monde (Sidali, 13/10/2026) : la page
  // redirige vers le Dashboard, les données des élèves sont conservées.
  { title: "Agent IA Setting", path: "/working/agent", icon: Bot, passRequired: true },
  // Studio vidéo : élèves du Pass AL BARAKA et Liberty (Sidali, 13/10/2026), la base décide.
  { title: "Studio", path: "/studio", icon: Film },
  // L'espace apporteur a sa PROPRE barre laterale : ajouter l'entree dans
  // DashboardLayout ne suffit pas, un apporteur ne la voit jamais.
  // Ouverts à tous les élèves avec un pass (Sidali, 13/10/2026), plus seulement après la formation Setting.
  { title: "Liens de paiement", path: "/working/lien-de-paiement", icon: Link2, passRequired: true },
  { title: "Dashboard", path: "/my-space", icon: BarChart3 },
  // Sidali (13/10/2026) : les élèves doivent trouver leur lien de tunnel du premier coup.
  { title: "Mon tunnel", path: "/my-space/tunnel", icon: Rocket },
  { title: "Mes Leads", path: "/my-space/leads", icon: Users },
  { title: "Mes Ventes", path: "/my-space/sales", icon: BadgeEuro },
  { title: "Commissions & Factures", path: "/my-space/commissions", icon: Receipt },
  { title: "Mon Profil", path: "/my-space/profile", icon: Settings },
];

const trainingNavItems: NavItem[] = [
  { title: "Formation", path: "/training", icon: GraduationCap },
  { title: "Mes Certificats", path: "/training/certificats", icon: Award },
  // Pages réservées aux porteurs de pass AL BARAKA ou Liberty.
  // Apparaissent dans la sidebar uniquement si hasAnyPass=true.
  { title: "Ressources", path: "/training/ressources", icon: FolderDown, passRequired: true },
  { title: "Rôle-Play", path: "/training/role-play", icon: Bot, passRequired: true },
  { title: "Quiz", path: "/training/quiz", icon: TrendingUp, passRequired: true },
];

const coachingNavItems: NavItem[] = [
  { title: "Mes Coachings", path: "/my-space/coaching-calendar", icon: CalendarDays, passRequired: true },
  // « Historique » (/mon-coaching) masqué le 20/05/2026 (demande CEO).
];

const pageTitles: Record<string, string> = {
  "/my-space": "Dashboard",
  "/my-space/tunnel": "Mon tunnel",
  "/studio": "Studio",
  "/studio/face-camera": "Studio",
  "/studio/voix-off": "Studio",
  "/studio/hybride": "Studio",
  "/studio/scripts": "Studio",
  "/studio/abonnement": "Studio",
  "/my-space/leads": "Mes Leads",
  "/my-space/sales": "Mes Ventes",
  "/my-space/commissions": "Commissions & Factures",
  "/my-space/profile": "Mon Profil",
  "/my-space/coaching-calendar": "Mes Coachings",
  "/working/activity": "Mon Activité",
  "/working/organisation": "Mon Organisation",
  "/working/agent": "Agent IA Setting",
  "/working/lien-de-paiement": "Liens de paiement",
  "/training": "Formation",
  "/training/certificats": "Mes Certificats",
  "/training/ressources": "Ressources",
  "/training/scripts-en-ligne": "Scripts en ligne",
  "/training/role-play": "Rôle-Play",
  "/training/quiz": "Quiz",
};

type Space = "working" | "training" | "coaching";

function detectSpace(pathname: string): Space {
  if (pathname.startsWith("/training") || pathname.startsWith("/parcours/")) return "training";
  if (pathname.startsWith("/mon-coaching") || pathname === "/my-space/coaching-calendar") {
    return "coaching";
  }
  return "working";
}

const PAGES_OUVERTES_SI_SUSPENDU = ["/my-space/commissions", "/my-space/profile"];

function AccesSuspendu() {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center" data-testid="acces-suspendu">
      <div className="p-4 rounded-full bg-muted mb-4">
        <Lock className="h-8 w-8 text-muted-foreground" />
      </div>
      <h3 className="text-lg font-semibold text-foreground mb-1">Ton accès est suspendu</h3>
      <p className="text-sm text-muted-foreground max-w-md">
        Ton Pass n'est plus actif. Pour retrouver ton espace, tes parcours et ta progression, contacte l'équipe AL BARAKA.
      </p>
      <p className="text-xs text-muted-foreground mt-3">Tes commissions et ton profil restent accessibles dans le menu.</p>
    </div>
  );
}

export default function ApporteurLayout() {
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const { profile, signOut } = useAuth();
  const { hasAnyPass, accesCoupe } = useUserPass();
  // Règle de Sidali (13/10/2026) : pass retiré ou vente « perdue » = plus rien.
  // Seuls restent ses commissions (l'argent déjà gagné lui est dû) et son profil
  // (coordonnées bancaires).
  const suspendu = accesCoupe && profile?.role === "apporteur";
  const pageAutoriseeSiSuspendu = PAGES_OUVERTES_SI_SUSPENDU.some((p) => location.pathname.startsWith(p));
  const { has: aDebloque } = useFeatureUnlocks();
  const { aAcces: aAccesTunnel } = useAccesTunnel();
  const { data: accesStudio } = useStudioAcces();

  const currentSpace = detectSpace(location.pathname);
  const pageTitle = pageTitles[location.pathname] || (location.pathname.startsWith("/training/role-play/") ? "Mes appels" : "Mon espace");
  const initials = profile?.full_name
    ? profile.full_name.split(" ").map((n: string) => n[0]).join("").toUpperCase().slice(0, 2)
    : "U";

  const activeItems: NavItem[] = (() => {
    if (suspendu) {
      return workingNavItems.filter((item) => PAGES_OUVERTES_SI_SUSPENDU.includes(item.path));
    }
    if (currentSpace === "training") {
      // Filtre les items passRequired (Ressources, Rôle-Play, Quiz) selon le pass.
      return trainingNavItems.filter((item) => !item.passRequired || hasAnyPass);
    }
    if (currentSpace === "coaching") {
      return coachingNavItems.filter((item) => !item.passRequired || hasAnyPass);
    }
    // working : on filtre les entrées verrouillées.
    return workingNavItems.filter((item) => {
      // Comme dans DashboardLayout : on ne montre pas une entree dont la page
      // afficherait un ecran verrouille.
      if (item.featureRequired && !aDebloque(item.featureRequired)) return false;
      if (item.passRequired && !hasAnyPass) return false;
      if (item.path === "/my-space/tunnel" && !aAccesTunnel) return false;
      if (item.path === "/studio" && !accesStudio?.ouvert) return false;
      return true;
    });
  })();

  const renderNavItems = () =>
    activeItems.map((item) => {
      // /parcours/* doit garder l'item "Formation" actif dans la sidebar
      const extraActive =
        item.path === "/training" && location.pathname.startsWith("/parcours/");
      return (
      <NavLink
        key={item.path}
        to={item.path}
        end={item.path === "/my-space" || item.path === "/training"}
        onClick={() => setSidebarOpen(false)}
        className={({ isActive }) =>
          `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
            (isActive || extraActive) ? "gradient-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground hover:bg-secondary"
          }`
        }
      >
        <item.icon className="h-4 w-4" />
        {item.title}
      </NavLink>
      );
    });

  return (
    <div className="min-h-screen flex bg-background">
      {sidebarOpen && (
        <div className="fixed inset-0 bg-background/80 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-card border-r border-border flex flex-col transition-transform lg:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <div className="border-b border-border">
          <div className="flex items-center justify-between px-5 pt-5 pb-4">
            <div className="flex flex-col">
              <span className="font-heading text-xl font-semibold tracking-[0.25em] text-gold-gradient leading-none">
                AL BARAKA
              </span>
              <div className="mt-2.5 h-px w-full bg-gradient-to-r from-gold-500/60 via-gold-400/30 to-transparent" />
            </div>
            <button className="ml-3 lg:hidden text-muted-foreground shrink-0" onClick={() => setSidebarOpen(false)}>
              <X className="h-5 w-5" />
            </button>
          </div>
          {!suspendu && <SpaceSwitcher />}
        </div>

        <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
          {renderNavItems()}
        </nav>

        {profile?.is_also_apporteur && (
          <div className="p-3 border-t border-border shrink-0">
            <NavLink
              to="/dashboard"
              onClick={() => setSidebarOpen(false)}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors w-full"
            >
              <ArrowLeftRight className="h-4 w-4" />
              Espace Collaborateur
            </NavLink>
          </div>
        )}
      </aside>

      <div className="flex-1 flex flex-col min-w-0 lg:ml-64">
        <header className="h-16 border-b border-border flex items-center justify-between gap-2 px-3 sm:px-6 bg-card/50 backdrop-blur-sm sticky top-0 z-30">
          {/* Sur mobile, le titre se tronque et les boutons se serrent : rien ne dépasse de l'écran. */}
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button className="lg:hidden text-muted-foreground" onClick={() => setSidebarOpen(true)}>
              <Menu className="h-5 w-5" />
            </button>
            <h1 className="truncate text-base sm:text-lg font-bold text-foreground font-heading">{pageTitle}</h1>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
            {!suspendu && <MenuLiensPaiement />}
            {!suspendu && <DiscordButton />}

            {!suspendu && <DriveButton />}

            <NotificationsBell />

            <button
              onClick={toggleTheme}
              className="p-1.5 sm:p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>

            <div className="relative">
              <button
                onClick={() => setDropdownOpen(!dropdownOpen)}
                className="flex items-center gap-2 p-1 sm:p-1.5 rounded-lg hover:bg-secondary transition-colors"
              >
                <Avatar className="h-8 w-8 text-xs">
                  {profile?.avatar_url ? <AvatarImage src={profile.avatar_url} alt={profile.full_name} /> : null}
                  <AvatarFallback className="gradient-primary text-primary-foreground text-xs font-bold">{initials}</AvatarFallback>
                </Avatar>
                <span className="text-sm font-medium text-foreground hidden sm:block">
                  {profile?.full_name || "Utilisateur"}
                </span>
                <ChevronDown className="hidden sm:block h-3 w-3 text-muted-foreground" />
              </button>

              {dropdownOpen && (
                <>
                  <div className="fixed inset-0 z-40" onClick={() => setDropdownOpen(false)} />
                  <div className="absolute right-0 top-full mt-2 w-48 bg-card border border-border rounded-xl shadow-lg z-50 py-1">
                    <NavLink
                      to="/my-space/profile"
                      onClick={() => setDropdownOpen(false)}
                      className="w-full px-4 py-2 text-left text-sm text-foreground hover:bg-secondary flex items-center gap-2"
                    >
                      <User className="h-4 w-4" /> Mon profil
                    </NavLink>
                    <button
                      onClick={() => { setDropdownOpen(false); signOut(); }}
                      className="w-full px-4 py-2 text-left text-sm text-destructive hover:bg-secondary flex items-center gap-2"
                    >
                      <LogOut className="h-4 w-4" /> Déconnexion
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-6">
          {/* Les pages sont chargées à la demande : le menu reste affiché pendant ce temps. */}
          <Suspense fallback={<ChargementPage />}>
            {suspendu && !pageAutoriseeSiSuspendu ? <AccesSuspendu /> : <Outlet />}
          </Suspense>
        </main>
      </div>
    </div>
  );
}

// Exposed for unit testing
export { detectSpace };
