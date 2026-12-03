import { Outlet, NavLink, useLocation, Navigate } from "react-router-dom";
import SpaceSwitcher from "./SpaceSwitcher";
import { Home, Users, Phone, BookUser, BadgeEuro, CreditCard, User, Sun, Moon, LogOut, ChevronDown, Menu, X, FileText, FileSignature, Percent, Database, PlusCircle, ArrowLeftRight, Receipt, UsersRound, GraduationCap, BookOpen, Settings2, Briefcase, MessageSquare, MessageCircle, FolderDown, Sparkles, Bot, TrendingUp, CalendarDays, Megaphone, Ticket, Map, Webhook, Link2, Video, Film, Hash, Mail, FlaskConical, ClipboardList, Globe, Gauge, AudioLines } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { useTheme } from "@/components/ThemeProvider";
import { Suspense, useState } from "react";
import { ChargementPage } from "@/components/ChargementPage";
import { useAuth } from "@/hooks/useAuth";
import BulleAssistantEquipe from "@/components/assistant/BulleAssistantEquipe";
import { useStudioAcces } from "@/hooks/useStudioAcces";
import { useUserPass } from "@/hooks/useUserPass";
import { useFeatureUnlocks, type FeatureKey } from "@/hooks/useFeatureUnlock";
import { NotificationsBell } from "@/components/notifications/NotificationsBell";
import { DiscordButton } from "@/components/DiscordButton";
import { MenuLiensPaiement } from "@/components/MenuLiensPaiement";
import { DriveButton } from "@/components/DriveButton";

interface NavItem {
  title: string;
  path: string;
  icon: React.ElementType;
  roles: string[];
  adminSection?: boolean;
  coachOnly?: boolean;
  apporteurOnly?: boolean;
  passOrStaff?: boolean;
  /** Affiche pour CEO/collab toujours, et pour apporteur uniquement s'il a un pass.
   *  Différent de passOrStaff (qui exige aussi le pass pour collab). */
  staffOrApporteurWithPass?: boolean;
  /** Masque l'entree tant que la fonctionnalite n'est pas debloquee.
   *  Different de passRequired : porte sur l'avancement de la formation,
   *  pas sur la possession d'un pass. */
  featureRequired?: FeatureKey;
  /** Studio vidéo : visible si la base ouvre le Studio à la personne (studio_ouvert). */
  studioRequired?: boolean;
}

const workingNavItems: NavItem[] = [
  { title: "Mon Activité", path: "/working/activity", icon: TrendingUp, roles: ["ceo", "collaborateur", "apporteur"], apporteurOnly: true },
  { title: "Mon Organisation", path: "/working/organisation", icon: CalendarDays, roles: ["ceo", "collaborateur", "apporteur"], apporteurOnly: true },
  // Personal Brand désactivé pour tout le monde (Sidali, 13/10/2026).
  { title: "Agent IA Setting", path: "/working/agent", icon: Bot, roles: ["ceo", "collaborateur", "apporteur"], passOrStaff: true },
  // Debloquee par la formation Setting a 100 %, comme le canal Discord Setting.
  // La page verifie elle-meme le pass actif ET le deblocage.
  // Ouverts à tous les élèves avec un pass (Sidali, 13/10/2026), plus seulement après la formation Setting.
  { title: "Liens de paiement", path: "/working/lien-de-paiement", icon: Link2, roles: ["ceo", "collaborateur", "apporteur"], passOrStaff: true },
  // Studio vidéo : élèves du Pass AL BARAKA et Liberty (Sidali, 13/10/2026), la base décide.
  { title: "Studio", path: "/studio", icon: Film, roles: ["ceo", "collaborateur", "apporteur"], studioRequired: true },
  // After separator
  { title: "Mon Dashboard", path: "/dashboard", icon: Home, roles: ["ceo", "collaborateur", "apporteur", "agence"], adminSection: true },
  { title: "Leads", path: "/leads", icon: Users, roles: ["ceo", "collaborateur"], adminSection: true },
  { title: "Mes Calls", path: "/calls", icon: Phone, roles: ["ceo", "collaborateur"], adminSection: true },
  // Moteur de rendez-vous interne (28/11/2026) : connexion de l'agenda perso.
  { title: "Mon agenda", path: "/agenda", icon: CalendarDays, roles: ["ceo", "collaborateur"], adminSection: true },
  { title: "Planning", path: "/agenda/planning", icon: CalendarDays, roles: ["ceo", "collaborateur"], adminSection: true },
  { title: "Contacts", path: "/contacts", icon: BookUser, roles: ["ceo"], adminSection: true },
  { title: "Mes Ventes", path: "/sales", icon: BadgeEuro, roles: ["ceo", "collaborateur", "apporteur"], adminSection: true },
  { title: "Mes Paiements", path: "/payments", icon: CreditCard, roles: ["ceo", "collaborateur"], adminSection: true },
  { title: "Mes Commissions", path: "/my-commissions", icon: Receipt, roles: ["ceo", "collaborateur", "agence"], adminSection: true },
  { title: "A/B Testing", path: "/ab-tests", icon: FlaskConical, roles: ["ceo", "agence"], adminSection: true },
  { title: "Mon profil", path: "/profile", icon: User, roles: ["agence"] },
];

const adminNavItems: NavItem[] = [
  { title: "Équipe", path: "/admin/team", icon: UsersRound, roles: ["ceo"] },
  { title: "Annonces", path: "/admin/announcements", icon: Megaphone, roles: ["ceo"] },
  { title: "Quiz prospection", path: "/admin/quiz-lead", icon: Sparkles, roles: ["ceo"] },
  { title: "Lead Scoring", path: "/admin/lead-scoring", icon: Sparkles, roles: ["ceo"] },
  { title: "Questionnaire client", path: "/admin/questionnaire", icon: ClipboardList, roles: ["ceo"] },
  { title: "Commissions", path: "/admin/commissions", icon: Percent, roles: ["ceo"] },
  { title: "Liens de paiement", path: "/admin/payment-links", icon: Link2, roles: ["ceo"] },
  { title: "Conférences", path: "/admin/conferences", icon: Video, roles: ["ceo"] },
  // Moteur de rendez-vous interne (28/11/2026) : ouverture des agendas (bascule depuis Calendly), réglages, hôtes.
  { title: "Agendas", path: "/admin/agendas", icon: CalendarDays, roles: ["ceo"] },
  { title: "Site vitrine", path: "/admin/site-vitrine", icon: Globe, roles: ["ceo"] },
  { title: "Factures", path: "/admin/invoices", icon: FileText, roles: ["ceo"] },
  { title: "Contrats clients", path: "/admin/contracts", icon: FileSignature, roles: ["ceo"] },
  { title: "Données", path: "/admin/data", icon: Database, roles: ["ceo"] },
  { title: "Consommation IA", path: "/admin/ia", icon: Gauge, roles: ["ceo"] },
  { title: "Agent IA", path: "/admin/agent-knowledge", icon: Bot, roles: ["ceo"] },
  { title: "Créer", path: "/admin/create", icon: PlusCircle, roles: ["ceo"] },
  { title: "Webhooks Calendly", path: "/admin/webhooks/calendly", icon: Webhook, roles: ["ceo"] },
  { title: "Discord", path: "/admin/discord", icon: Hash, roles: ["ceo"] },
  { title: "Campagne Emails", path: "/admin/email-campaign", icon: Mail, roles: ["ceo"] },
  { title: "Campagne SMS", path: "/admin/sms-campaign", icon: MessageCircle, roles: ["ceo"] },
];

const trainingNavItems: NavItem[] = [
  { title: "Formation", path: "/training", icon: GraduationCap, roles: ["ceo", "collaborateur"] },
  // Ressources / Rôle-Play / Quiz : ouverts à CEO/collab toujours, et aux apporteurs
  // (purs ou is_also_apporteur) avec pass AL BARAKA ou Liberty.
  { title: "Ressources", path: "/training/ressources", icon: FolderDown, roles: ["ceo", "collaborateur", "apporteur"], staffOrApporteurWithPass: true },
  { title: "Rôle-Play", path: "/training/role-play", icon: Bot, roles: ["ceo", "collaborateur", "apporteur"], staffOrApporteurWithPass: true },
  { title: "Quiz", path: "/training/quiz", icon: TrendingUp, roles: ["ceo", "collaborateur", "apporteur"], staffOrApporteurWithPass: true },
  { title: "Suivi Élèves", path: "/admin/training/students", icon: UsersRound, roles: ["ceo"] },
  { title: "Accès & Pass", path: "/admin/training/access", icon: Ticket, roles: ["ceo"] },
  { title: "Gestion", path: "/admin/training/manage", icon: Settings2, roles: ["ceo"] },
  { title: "Parcours", path: "/admin/parcours", icon: Map, roles: ["ceo"] },
];

const coachingNavItems: NavItem[] = [
  { title: "Calendrier", path: "/coaching/calendar", icon: CalendarDays, roles: ["ceo", "collaborateur", "apporteur"], passOrStaff: true },
  { title: "Analyse d'appels", path: "/coaching/analyse-appels", icon: AudioLines, roles: ["ceo", "collaborateur", "apporteur"], coachOnly: true },
  // « Évaluations » (/coaching) et « Historique » (/mon-coaching) masqués le
  // 20/05/2026 sur demande CEO (sections peu utilisées). Pages et tables
  // conservées — réactivables en restaurant ces deux entrées + les routes
  // dans App.tsx.
  { title: "Administration", path: "/admin/coaching", icon: Settings2, roles: ["ceo"] },
];
const pageTitles: Record<string, string> = {
  "/dashboard": "Mon Dashboard",
  "/leads": "Leads",
  "/calls": "Mes Calls",
  "/agenda": "Mon agenda",
  "/agenda/planning": "Planning",
  "/contacts": "Contacts",
  "/sales": "Mes Ventes",
  "/payments": "Mes Paiements",
  "/my-commissions": "Mes Commissions",
  "/ab-tests": "A/B Testing",
  "/admin/team": "Équipe",
  "/admin/announcements": "Annonces",
  "/admin/quiz-lead": "Quiz prospection",
  "/admin/lead-scoring": "Lead Scoring",
  "/admin/questionnaire": "Questionnaire client",
  "/admin/invitations": "Invitations & Accès",
  "/admin/webhooks/calendly": "Webhooks Calendly",
  "/admin/discord": "Administration Discord",
  "/admin/parcours": "Parcours",
  "/admin/invoices": "Factures Apporteurs",
  "/admin/contracts": "Contrats clients",
  "/admin/commissions": "Commissions",
  "/admin/payment-links": "Liens de paiement",
  "/admin/conferences": "Conférences",
  "/admin/agendas": "Agendas",
  "/admin/site-vitrine": "Site vitrine",
  "/admin/data": "Gestion des données",
  "/admin/scripts": "Gestion des scripts",
  "/admin/role-play": "Gestion Rôle-Play",
  "/training/role-play": "Rôle-Play",
  "/admin/quizzes": "Gestion Quiz",
  "/training/quiz": "Quiz",
  "/admin/training/manage": "Gestion",
  "/admin/training/students": "Suivi Élèves",
  "/admin/training/access": "Accès & Pass",
  "/admin/create": "Création complète",
  "/admin/agent-knowledge": "Base de connaissance Agent IA",
  "/admin/ia": "Consommation IA",
  "/my-space": "Mon espace",
  "/profile": "Mon profil",
  "/coaching/calendar": "Calendrier des coachings",
  "/coaching/analyse-appels": "Analyse d'appels",
  "/admin/coaching": "Administration Coaching",
  "/working/activity": "Mon Activité",
  "/working/organisation": "Mon Organisation",
  "/working/agent": "Agent IA Setting",
  "/working/lien-de-paiement": "Liens de paiement",
  "/studio": "Studio · Mes vidéos",
  "/training/ressources": "Ressources",
  "/training/scripts-en-ligne": "Scripts en ligne",
  "/training": "Formation",
  "/admin/training": "Gestion des formations",
};

export default function DashboardLayout() {
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const { profile, signOut } = useAuth();
  const { hasAnyPass } = useUserPass();
  const { has: aDebloque } = useFeatureUnlocks();

  // Redirect pure apporteurs to their dedicated space (except coaching routes)
  const isCoachingRoute = location.pathname.startsWith("/coaching") || location.pathname.startsWith("/mon-coaching");
  if (profile?.role === "apporteur" && !profile?.is_also_apporteur && !isCoachingRoute) {
    return <Navigate to="/training" replace />;
  }

  // Inactive collaborateurs who are also apporteurs go to apporteur space
  if (profile?.role === "collaborateur" && profile?.is_active === false && profile?.is_also_apporteur) {
    return <Navigate to="/training" replace />;
  }

  // Note : l'agence a désormais son propre AgencyDashboard sur /dashboard
  // (assemblage Marketing + Commissions). Pas de redirect vers /profile.

  const userRole = profile?.role || "apporteur";
  const isCeo = profile?.role === "ceo";
  const isCoachingSpace = location.pathname.startsWith("/coaching") || location.pathname.startsWith("/mon-coaching") || location.pathname === "/admin/coaching";
  const isTrainingSpace = location.pathname.startsWith("/training") || location.pathname.startsWith("/parcours/") || location.pathname.startsWith("/admin/training") || location.pathname.startsWith("/admin/scripts") || location.pathname.startsWith("/admin/role-play") || location.pathname.startsWith("/admin/quizzes");
  const isAdminSpace = location.pathname.startsWith("/admin/") && location.pathname !== "/admin/coaching" && !location.pathname.startsWith("/admin/training") && !location.pathname.startsWith("/admin/scripts") && !location.pathname.startsWith("/admin/role-play") && !location.pathname.startsWith("/admin/quizzes");

  // Dynamic page title: CEO sees "Suivi Activité" instead of "Mon Activité"
  const rawTitle =
    pageTitles[location.pathname] ||
    (location.pathname.startsWith("/studio/")
      ? "Studio"
      : location.pathname.startsWith("/coaching/analyse-appels/")
        ? "Analyse d'appels"
        : location.pathname.startsWith("/training/role-play/salle/")
          ? "Roleplay en visio"
          : location.pathname.startsWith("/training/role-play/")
            ? "Mes appels"
        : "Dashboard");
  const pageTitle = isCeo && location.pathname === "/working/activity" ? "Suivi Activité" : rawTitle;

  const isApporteurLike = profile?.role === "apporteur" || profile?.is_also_apporteur;
  const { data: accesStudio } = useStudioAcces();

  const filterItems = (items: NavItem[]) =>
    items.filter((item) => {
      if (!item.roles.includes(userRole)) return false;
      // Verifie AVANT les autres regles : inutile de montrer une entree dont
      // la page affichera un ecran verrouille. Pas de derogation early_access
      // ici — la page n'en accorde pas non plus, l'entree mentirait.
      if (item.featureRequired && !isCeo && !aDebloque(item.featureRequired)) return false;
      if (item.studioRequired) return isCeo || !!accesStudio?.ouvert;
      if (item.coachOnly) return profile?.is_coach || isCeo;
      if (item.apporteurOnly) return isApporteurLike || isCeo;
      if (item.passOrStaff) return hasAnyPass || profile?.is_coach || isCeo;
      // CEO/collab passent toujours, apporteur (pur ou hybride) doit avoir un pass.
      if (item.staffOrApporteurWithPass) {
        return userRole === "ceo" || userRole === "collaborateur" || hasAnyPass;
      }
      return true;
    });

  // Determine which nav to render
  let currentNavMode: "working" | "training" | "coaching" | "admin" = "working";
  if (isTrainingSpace) currentNavMode = "training";
  else if (isCoachingSpace) currentNavMode = "coaching";
  else if (isAdminSpace) currentNavMode = "admin";

  const initials = profile?.full_name
    ? profile.full_name.split(" ").map((n) => n[0]).join("").toUpperCase().slice(0, 2)
    : "U";

  const renderNavItems = () => {
    if (currentNavMode === "training") {
      const items = filterItems(trainingNavItems);
      return items.map((item) => <SidebarNavLink key={item.path} item={item} onClose={() => setSidebarOpen(false)} />);
    }
    if (currentNavMode === "coaching") {
      const items = filterItems(coachingNavItems);
      return items.map((item) => <SidebarNavLink key={item.path} item={item} onClose={() => setSidebarOpen(false)} />);
    }
    if (currentNavMode === "admin") {
      const items = filterItems(adminNavItems);
      return items.map((item) => <SidebarNavLink key={item.path} item={item} onClose={() => setSidebarOpen(false)} />);
    }
    // Working mode: tools first, then separator, then tracking/operational pages
    const allItems = filterItems(workingNavItems);
    const toolItems = allItems.filter((i) => !i.adminSection);
    const trackingItems = allItems.filter((i) => i.adminSection);
    return (
      <>
        {toolItems.map((item) => {
          const displayTitle = isCeo && item.path === "/working/activity" ? "Suivi Activité" : item.title;
          return <SidebarNavLink key={item.path} item={{ ...item, title: displayTitle }} onClose={() => setSidebarOpen(false)} />;
        })}
        {trackingItems.length > 0 && (
          <>
            <div className="my-3 mx-1 h-px bg-border" />
            {trackingItems.map((item) => (
              <SidebarNavLink key={item.path} item={item} onClose={() => setSidebarOpen(false)} />
            ))}
          </>
        )}
      </>
    );
  };

  return (
    <div className="min-h-screen flex bg-background">
      {/* Mobile overlay */}
      {sidebarOpen && (
        <div className="fixed inset-0 bg-background/80 z-40 lg:hidden" onClick={() => setSidebarOpen(false)} />
      )}

      {/* Sidebar */}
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
          <SpaceSwitcher />
        </div>

        <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
          {renderNavItems()}
        </nav>

        {profile?.is_also_apporteur && (
          <div className="p-3 border-t border-border">
            <NavLink
              to="/my-space"
              onClick={() => setSidebarOpen(false)}
              className="flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors w-full"
            >
              <ArrowLeftRight className="h-4 w-4" />
              Espace Apporteur
            </NavLink>
          </div>
        )}
      </aside>

      {/* Main area */}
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
            <MenuLiensPaiement />
            <DiscordButton />

            <DriveButton />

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
                      to="/profile"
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
            <Outlet />
          </Suspense>
        </main>
      </div>
      {/* Assistant équipe (29/11/2026) : Sabrina et le CEO seulement */}
      <BulleAssistantEquipe />
    </div>
  );
}

function SidebarNavLink({ item, onClose }: { item: NavItem; onClose: () => void }) {
  const location = useLocation();
  const needsEnd = item.path === "/training" || item.path === "/coaching" || item.path === "/mon-coaching" || item.path === "/agenda";
  // /parcours/* doit garder l'item "Formation" actif dans la sidebar
  const extraActive =
    item.path === "/training" && location.pathname.startsWith("/parcours/");

  // Pour les entrées avec query string (ex: /working/content?tab=personal-brand),
  // l'active se détermine en comparant pathname + search, pas pathname seul.
  const [itemPathname, itemSearch] = item.path.split("?");
  const hasQuery = !!itemSearch;
  const currentTab = new URLSearchParams(location.search).get("tab");
  const itemTab = hasQuery ? new URLSearchParams(itemSearch).get("tab") : null;
  const queryActive =
    hasQuery &&
    location.pathname === itemPathname &&
    (currentTab === itemTab || (itemTab === "personal-brand" && !currentTab));

  return (
    <NavLink
      to={item.path}
      end={needsEnd}
      onClick={onClose}
      className={({ isActive }) => {
        // Quand l'item a une query string, ignorer le isActive natif de NavLink
        // (il matche sur pathname seul et ferait clignoter les deux entrées).
        const active = hasQuery ? queryActive : isActive || extraActive;
        return `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
          active
            ? "gradient-primary text-primary-foreground"
            : "text-muted-foreground hover:text-foreground hover:bg-secondary"
        }`;
      }}
    >
      <item.icon className="h-4 w-4" />
      {item.title}
    </NavLink>
  );
}
