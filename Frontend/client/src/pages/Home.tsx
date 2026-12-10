/*
  Coastal Utility Atelier: warm daylight, editorial asymmetry, crisp rental utility,
  tactile artwork, and restrained clay-red interaction cues.

  The customer path (landing, catalogue, booking, my rides), staff desk, and
  Admin inventory, revenue, reservation, and audit views run on FastAPI.
*/
import { AuthDialog } from "@/components/AuthDialog";
import foldingBike from "@/assets/folding-bike.webp";
import japaneseBike from "@/assets/japanese-bike.webp";
import lingapRouteCard from "@/assets/lingap_routecard.webp";
import mountainBike from "@/assets/mountain-bike.webp";
import munozBikeFront from "@/assets/munoz-bike-front.webp";
import { BikeArt, BrandMark } from "@/components/Artwork";
import { useAuth } from "@/contexts/AuthContext";
import {
  useAdminAuditLogs,
  useAdminBikes,
  useAdminClosures,
  useAdminRevenue,
  useAdminUsers,
  useBikes,
  useMyBookings,
  useStaffBookings,
  useSwapRequests,
} from "@/hooks/useApi";
import { api, ApiError } from "@/lib/api";
import {
  DEFAULT_PICKUP_TIME,
  PICKUP_TIME_SLOTS,
  SHOP_ADDRESS,
  SHOP_MAPS_EMBED_URL,
  SHOP_MAPS_URL,
  WAIVER_VERSION,
  WALK_IN_FLEET_NOTE,
  WALK_IN_FULLY_BOOKED_NOTE,
} from "@/lib/constants";
import {
  formatDateLabel,
  formatDateTimeLabel,
  formatPickupLabel,
  formatPeso,
  formatTimeLabel,
  toAmount,
  todayIso,
} from "@/lib/format";
import {
  BIKE_STATUS_LABELS,
  BIKE_TYPE_LABELS,
  PAYMENT_STATUS_LABELS,
  RENTAL_STATUS_LABELS,
  ROLE_LABELS,
  type Bike,
  type BikeStatus,
  type BikeType,
  type Booking,
  type ClosureBufferMinutes,
  type ClosureKind,
  type ClosurePreview,
  type PaymentMethod,
  type RateSelected,
  type Rental,
  type RoleName,
  type ShopClosure,
  type ShopClosureCreate,
  type ShopSettings,
  type StaffBooking,
  type User,
} from "@/lib/types";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  Bike as BikeIcon,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  CreditCard,
  FileCheck2,
  House,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  MapPin,
  Menu,
  MoreHorizontal,
  PackageCheck,
  Search,
  Settings2,
  ShieldCheck,
  Ticket,
  UserRound,
  Users,
  WalletCards,
  X,
} from "lucide-react";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

type View = "landing" | "selection" | "customer" | "staff" | "admin";

type AppHistoryState = {
  view: View;
  stylePage: BikeType | null;
  customerScreen: string;
};

function appHistoryKey(state: AppHistoryState) {
  return `${state.view}:${state.stylePage ?? ""}:${state.customerScreen}`;
}

const BIKE_TYPES: BikeType[] = ["japanese", "folding", "mountain"];

const TYPE_COPY: Record<BikeType, { tint: string; tagline: string; blurb: string; photo: string }> = {
  japanese: {
    tint: "selection-sage",
    tagline: "City comfort",
    blurb: "Upright comfort, baskets, and an easy pace for the waterfront.",
    photo: japaneseBike,
  },
  folding: {
    tint: "selection-clay",
    tagline: "Compact utility",
    blurb: "Small, nimble, and ready for the city between stops.",
    photo: foldingBike,
  },
  mountain: {
    tint: "selection-forest",
    tagline: "Trail ready",
    blurb: "Confident control for open roads, climbs, and the edge of town.",
    photo: mountainBike,
  },
};

const WEEKLY_START_RULE = "Weekly rentals start on a Sunday or Monday";

function isWeeklyStartDay(iso: string) {
  const [year, month, day] = iso.split("-").map(Number);
  return [0, 1].includes(new Date(year, month - 1, day).getDay());
}

function rateFor(bike: Bike, rate: RateSelected): number {
  return toAmount(rate === "weekly" ? bike.weekly_rate : bike.daily_rate);
}

function canCancelBooking(booking: Booking): boolean {
  return (
    booking.booking_type !== "extension" &&
    booking.payment_status !== "cancelled" &&
    booking.rentals.length > 0 &&
    booking.rentals.every((rental) => rental.status === "reserved")
  );
}

function byPickupDate(a: StaffBooking, b: StaffBooking) {
  const date = a.expected_pickup_date.localeCompare(b.expected_pickup_date);
  if (date !== 0) return date;
  const time = (a.expected_pickup_time ?? "").localeCompare(b.expected_pickup_time ?? "");
  if (time !== 0) return time;
  return (a.booking_ref ?? a.id).localeCompare(b.booking_ref ?? b.id);
}

function queueActionRank(booking: StaffBooking): number {
  const { label } = deskStatus(booking);
  if (
    label === "Cash at counter" ||
    label === "GCash review" ||
    label === "GCash rejected"
  ) {
    return 0;
  }
  if (label === "Ready to release") return 1;
  if (label === "Overdue") return 2;
  if (label === "Out on rent") return 3;
  if (label === "Cancelled" || label === "Rejected") return 4;
  if (label === "Returned") return 5;
  return 6;
}

function byHandoffQueue(a: StaffBooking, b: StaffBooking) {
  const rank = queueActionRank(a) - queueActionRank(b);
  if (rank !== 0) return rank;
  return byPickupDate(a, b);
}

type OpsScreen = "queue" | "reservations" | "swaps" | "extensions";

// Phone-only bottom navigation (shown under 560px by CSS); desktop keeps the header tabs and sidebars.
function MobileTabBar<T extends string>({
  label,
  items,
  active,
  onSelect,
}: {
  label: string;
  items: { id: T; label: string; icon: React.ReactNode; badge?: number }[];
  active: T | null;
  onSelect: (id: T) => void;
}) {
  return (
    <nav className="mobile-tab-bar" aria-label={label}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={active === item.id ? "mobile-tab active" : "mobile-tab"}
          aria-current={active === item.id ? "page" : undefined}
          onClick={() => onSelect(item.id)}
        >
          <span className="mobile-tab-icon" aria-hidden="true">
            {item.icon}
            {item.badge ? <span className="mobile-tab-badge">{item.badge}</span> : null}
          </span>
          <span className="mobile-tab-label">
            {item.label}
            {item.badge ? <span className="sr-only">, {item.badge} need action</span> : null}
          </span>
        </button>
      ))}
    </nav>
  );
}

function StaffOpsNav({
  screen,
  onScreen,
  initials,
  name,
  roleLabel,
  badges,
}: {
  screen: OpsScreen;
  onScreen: (screen: OpsScreen) => void;
  initials: string;
  name: string;
  roleLabel: string;
  badges: Partial<Record<OpsScreen, number>>;
}) {
  return (
    <>
    <MobileTabBar
      label="Counter screens"
      active={screen}
      onSelect={onScreen}
      items={[
        { id: "queue", label: "Queue", icon: <LayoutDashboard size={20} />, badge: badges.queue },
        { id: "reservations", label: "Reservations", icon: <CalendarDays size={20} />, badge: badges.reservations },
        { id: "swaps", label: "Swaps", icon: <ClipboardCheck size={20} />, badge: badges.swaps },
        { id: "extensions", label: "Extensions", icon: <Clock3 size={20} />, badge: badges.extensions },
      ]}
    />
    <aside className="app-sidebar ops-sidebar">
      <div className="ops-profile">
        <span className="avatar staff-avatar">{initials || "ST"}</span>
        <div>
          <strong>{name}</strong>
          <small>{roleLabel} · Bagong Sikat</small>
        </div>
      </div>
      <div className="sidebar-nav-label">Operations</div>
      <button
        className={screen === "queue" ? "sidebar-link active" : "sidebar-link"}
        type="button"
        onClick={() => onScreen("queue")}
      >
        <LayoutDashboard size={17} /> Today&apos;s queue
      </button>
      <button
        className={screen === "reservations" ? "sidebar-link active" : "sidebar-link"}
        type="button"
        onClick={() => onScreen("reservations")}
      >
        <CalendarDays size={17} /> Reservations
      </button>
      <button
        className={screen === "swaps" ? "sidebar-link active" : "sidebar-link"}
        type="button"
        onClick={() => onScreen("swaps")}
      >
        <ClipboardCheck size={17} /> Swap requests
      </button>
      <button
        className={screen === "extensions" ? "sidebar-link active" : "sidebar-link"}
        type="button"
        onClick={() => onScreen("extensions")}
      >
        <Clock3 size={17} /> Extension requests
      </button>
    </aside>
    </>
  );
}

function deskStatus(booking: StaffBooking): { label: string; tone: string } {
  if (booking.payment_status === "pending_verification") {
    return { label: "GCash review", tone: "clay" };
  }
  if (booking.payment_status === "unpaid_pending_pickup") {
    return { label: "Cash at counter", tone: "clay" };
  }
  if (booking.payment_status === "rejected") {
    if (
      booking.rentals.length > 0 &&
      booking.rentals.every((rental) => rental.status === "cancelled")
    ) {
      return { label: "Rejected", tone: "muted" };
    }
    return { label: "GCash rejected", tone: "clay" };
  }
  if (booking.payment_status === "cancelled") {
    return { label: "Cancelled", tone: "muted" };
  }
  if (booking.rentals.some((rental) => rental.status === "overdue")) {
    return { label: "Overdue", tone: "clay" };
  }
  if (booking.rentals.some((rental) => rental.status === "active")) {
    return { label: "Out on rent", tone: "navy" };
  }
  if (
    booking.payment_status === "paid" &&
    booking.rentals.length > 0 &&
    booking.rentals.every((rental) => rental.status === "reserved")
  ) {
    return { label: "Ready to release", tone: "sage" };
  }
  if (
    booking.rentals.length > 0 &&
    booking.rentals.every((rental) => rental.status === "returned")
  ) {
    return { label: "Returned", tone: "sage" };
  }
  return { label: PAYMENT_STATUS_LABELS[booking.payment_status], tone: "neutral" };
}

function Pill({ children, tone = "neutral" }: { children: React.ReactNode; tone?: string }) {
  return <span className={`app-pill pill-${tone}`}>{children}</span>;
}

function WalkInFleetNote({
  message = WALK_IN_FLEET_NOTE,
}: {
  message?: string;
}) {
  return (
    <p className="walk-in-fleet-note">
      <MapPin size={14} aria-hidden />
      <span>{message}</span>
    </p>
  );
}

function AsyncNote({
  message,
  onRetry,
  tone = "info",
}: {
  message: string;
  onRetry?: () => void;
  tone?: "info" | "error";
}) {
  return (
    <div className={tone === "error" ? "async-note is-error" : "async-note"} role="status">
      {tone === "error" && <AlertTriangle size={15} />}
      <span>{message}</span>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );
}

function isHoursOverrideActive(shop: ShopSettings | null, now = Date.now()): boolean {
  if (!shop?.schedule_override_until) return false;
  return Date.parse(shop.schedule_override_until) > now;
}

function pickCurrentClosure(rows: ShopClosure[], now: number): ShopClosure | null {
  const active = rows.filter((row) => {
    const start = Date.parse(row.effective_starts_at);
    const end = Date.parse(row.effective_ends_at);
    return Number.isFinite(start) && Number.isFinite(end) && start <= now && now < end;
  });
  return active.find((row) => row.kind === "full_day") ?? active[0] ?? null;
}

function pickNextClosure(rows: ShopClosure[], now: number): ShopClosure | null {
  return (
    [...rows]
      .filter((row) => Date.parse(row.effective_starts_at) > now)
      .sort(
        (a, b) => Date.parse(a.effective_starts_at) - Date.parse(b.effective_starts_at),
      )[0] ?? null
  );
}

type ShopScheduleNotice = {
  tone: "closed" | "hours" | "upcoming";
  topline: string;
  title: string;
  detail: string;
  extra?: string;
};

function shopScheduleNotice(
  shop: ShopSettings | null,
  closures: ShopClosure[],
  now = Date.now(),
): ShopScheduleNotice | null {
  if (shop && !shop.is_open) {
    return {
      tone: "closed",
      topline: shop.reason ? `Closed · ${shop.reason}` : "Closed",
      title: "Shop is closed",
      detail: shop.reason || "Please check back later.",
    };
  }

  let current = pickCurrentClosure(closures, now);
  if (current?.kind === "hours" && isHoursOverrideActive(shop, now)) {
    current = null;
  }

  if (current?.kind === "full_day") {
    const until = formatDateTimeLabel(current.effective_ends_at);
    return {
      tone: "closed",
      topline: until ? `Closed until ${until}` : "Closed",
      title: current.message || "Scheduled close",
      detail: until ? `Closed until ${until}.` : "Closed for these dates.",
      extra: "Bookings for these dates are paused.",
    };
  }

  if (current?.kind === "hours") {
    const until = formatDateTimeLabel(current.effective_ends_at);
    return {
      tone: "hours",
      topline: until ? `Counter closed until ${until}` : "Counter closed",
      title: current.message || "Counter is closed",
      detail: until ? `Desk closed until ${until}.` : "The desk is closed.",
      extra: "You can still book online.",
    };
  }

  const next = pickNextClosure(closures, now);
  if (!next) return null;
  const start = formatDateTimeLabel(next.effective_starts_at);
  const end = formatDateTimeLabel(next.effective_ends_at);
  const kind = next.kind === "full_day" ? "Full-day close" : "Counter close";
  return {
    tone: "upcoming",
    topline: start ? `Next close · ${start}` : "Scheduled close coming",
    title: next.message || `Next: ${kind}`,
    detail: start && end ? `${start} → ${end}` : kind,
  };
}

// =============================================================================
// Header
// =============================================================================

function AppHeader({
  view,
  setView,
  onRequestSignIn,
}: {
  view: View;
  setView: (view: View) => void;
  onRequestSignIn: () => void;
}) {
  const { session, profile, loading: authLoading, signOut } = useAuth();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shopNotice, setShopNotice] = useState<ShopSettings | null>(null);
  const [shopClosures, setShopClosures] = useState<ShopClosure[]>([]);
  const drawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getShopSettings(controller.signal)
      .then(setShopNotice)
      .catch(() => {
        if (!controller.signal.aborted) setShopNotice(null);
      });
    api
      .listShopClosures(controller.signal)
      .then(setShopClosures)
      .catch(() => {
        if (!controller.signal.aborted) setShopClosures([]);
      });
    const onSettings = (event: Event) => {
      const detail = (event as CustomEvent<ShopSettings>).detail;
      if (detail) setShopNotice(detail);
    };
    const onClosures = () => {
      api
        .listShopClosures()
        .then(setShopClosures)
        .catch(() => setShopClosures([]));
    };
    window.addEventListener("shop-settings", onSettings);
    window.addEventListener("shop-closures", onClosures);
    return () => {
      controller.abort();
      window.removeEventListener("shop-settings", onSettings);
      window.removeEventListener("shop-closures", onClosures);
    };
  }, []);

  const scheduleNotice = shopScheduleNotice(shopNotice, shopClosures);

  const role = profile?.role;
  const tabs: { id: View; label: string }[] = [
    { id: "landing", label: "Home" },
    { id: "selection", label: "Bikes" },
    { id: "customer", label: "My rides" },
  ];
  // Staff and admin surfaces only exist for accounts the backend says hold that
  // role, rather than being open to every visitor as in the prototype.
  if (role === "staff" || role === "admin") tabs.push({ id: "staff", label: "Staff" });
  if (role === "admin") tabs.push({ id: "admin", label: "Admin" });

  const initials = (profile?.name ?? profile?.email ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");

  const closeMenu = () => setMenuOpen(false);
  // Customers navigate with the bottom tab bar on phones; only staff/admin keep the menu (role switch + sidebars).
  const hasRoleMenu = role === "staff" || role === "admin";

  useEffect(() => {
    const hasSidebar = view === "admin" || view === "staff" || view === "customer";
    document.documentElement.classList.toggle("mobile-nav-open", menuOpen);
    document.documentElement.classList.toggle(
      "mobile-nav-has-sidebar",
      menuOpen && hasSidebar,
    );
    return () => {
      document.documentElement.classList.remove("mobile-nav-open");
      document.documentElement.classList.remove("mobile-nav-has-sidebar");
    };
  }, [menuOpen, view]);

  useEffect(() => {
    if (!menuOpen) {
      document.documentElement.style.removeProperty("--mobile-nav-tabs-h");
      return;
    }
    const el = drawerRef.current;
    const syncHeight = () => {
      document.documentElement.style.setProperty(
        "--mobile-nav-tabs-h",
        `${el?.offsetHeight ?? 0}px`,
      );
    };
    syncHeight();
    if (!el) return;
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty("--mobile-nav-tabs-h");
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    const onClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement;
      if (target.closest(".mobile-menu-button")) return;
      if (target.closest(".sidebar-link")) closeMenu();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("click", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("click", onClick);
    };
  }, [menuOpen]);

  return (
    <>
      <div className="app-topline">
        <span className="topline-date">
          Today · {formatDateLabel(todayIso())}
        </span>
        {scheduleNotice && (
          <span
            className={
              scheduleNotice.tone === "upcoming" || scheduleNotice.tone === "hours"
                ? "topline-schedule"
                : "topline-closed"
            }
          >
            {scheduleNotice.topline}
          </span>
        )}
      </div>
      <header className="app-header">
        <button
          className="app-brand"
          onClick={() => {
            closeMenu();
            setView("landing");
          }}
          aria-label="Go to Muñoz Bike Rental home"
        >
          <span className="app-brand-mark">
            <BrandMark />
          </span>
          <span>Muñoz Bike Rental</span>
        </button>

        <nav className="role-switcher" aria-label="Main navigation">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              className={view === tab.id ? "role-tab active" : "role-tab"}
              onClick={() => setView(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="app-header-actions">
          {session && profile ? (
            <>
              <button
                className={hasRoleMenu ? "header-icon-button" : "header-icon-button header-signout-mobile"}
                onClick={() => {
                  void signOut();
                  toast.success("Signed out");
                  closeMenu();
                  setView("landing");
                }}
                aria-label="Sign out"
              >
                <LogOut size={17} />
              </button>
              <button
                className="profile-chip"
                onClick={() => {
                  closeMenu();
                  setView("customer");
                }}
                aria-label="My rides"
              >
                <span className="avatar">{initials || "MB"}</span>
              </button>
            </>
          ) : session && authLoading ? (
            <span className="sign-in-button" aria-live="polite">
              Signing in…
            </span>
          ) : (
            <button className="sign-in-button" onClick={onRequestSignIn}>
              <UserRound size={15} /> Sign in
            </button>
          )}
          {hasRoleMenu && (
          <button
            className={
              view === "admin" || view === "staff" || view === "customer"
                ? "mobile-menu-button"
                : "mobile-menu-button mobile-menu-tabs-only"
            }
            onClick={() => setMenuOpen((open) => !open)}
            aria-label={menuOpen ? "Close menu" : "Open menu"}
            aria-expanded={menuOpen}
            aria-controls="mobile-nav-drawer"
          >
            {menuOpen ? <X size={19} /> : <Menu size={19} />}
          </button>
          )}
        </div>
      </header>
      {scheduleNotice && (
        <div
          className={
            scheduleNotice.tone === "upcoming"
              ? "shop-closed-banner is-upcoming"
              : scheduleNotice.tone === "hours"
                ? "shop-closed-banner is-hours"
                : "shop-closed-banner"
          }
          role="status"
        >
          <strong>{scheduleNotice.title}</strong>
          <span>
            {scheduleNotice.detail}
            {scheduleNotice.extra ? (
              <span className="banner-extra"> {scheduleNotice.extra}</span>
            ) : null}
          </span>
        </div>
      )}
      {menuOpen && (
        <>
          <button
            type="button"
            className="mobile-nav-backdrop"
            aria-label="Close menu"
            onClick={closeMenu}
          />
          <div id="mobile-nav-drawer" className="mobile-nav-drawer" ref={drawerRef}>
            <nav className="mobile-nav-tabs" aria-label="Pages">
              {tabs.map((tab) => (
                <button
                  key={tab.id}
                  className={view === tab.id ? "mobile-nav-tab active" : "mobile-nav-tab"}
                  onClick={() => {
                    closeMenu();
                    setView(tab.id);
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
            {session && profile && (
              <button
                className="mobile-nav-signout"
                type="button"
                onClick={() => {
                  void signOut();
                  toast.success("Signed out");
                  closeMenu();
                  setView("landing");
                }}
              >
                <LogOut size={16} /> Sign out
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

// =============================================================================
// Landing
// =============================================================================

function LandingView({ onBook }: { onBook: (type?: BikeType) => void }) {
  const { data: bikes, loading, error, reload } = useBikes(null, "daily");
  const [activeType, setActiveType] = useState<BikeType>("japanese");

  // One representative price per type: the cheapest bike currently in service.
  const summary = useMemo(() => {
    const map = new Map<BikeType, { from: number; count: number }>();
    for (const bike of bikes ?? []) {
      const price = toAmount(bike.daily_rate);
      const current = map.get(bike.type);
      map.set(bike.type, {
        from: current ? Math.min(current.from, price) : price,
        count: (current?.count ?? 0) + 1,
      });
    }
    return map;
  }, [bikes]);

  const current = summary.get(activeType);

  return (
    <main id="main" className="landing-page">
      <section className="landing-hero">
        <div className="landing-hero-copy">
          <span className="landing-eyebrow">
            <span className="eyebrow-rule" /> Muñoz Bike Rental · Bagong Sikat
          </span>
          <h1>
            Take the <em>long way</em>
            <br />
            home.
          </h1>
          <p>
            Good bikes for slow mornings, salty air, and every unexpected turn. Pick
            one up by the counter and make a day of it.
          </p>
          <div className="landing-actions">
            <button className="primary-button landing-cta" onClick={() => onBook()}>
              Find your bike <ArrowRight size={16} />
            </button>
            <a className="quiet-link" href="#landing-way">
              See how it works <ArrowDownRight size={15} />
            </a>
          </div>
          <div className="landing-proof">
            <span>
              <CheckCircle2 size={15} /> No payment until pickup
            </span>
          </div>
        </div>
        <div className="landing-hero-art">
          <img src={munozBikeFront} alt="A Muñoz Bike Rental ride on a Muñoz street" />
          <div className="landing-art-overlay" />
          <span className="landing-art-stamp">
            MBR
            <br />
            <small>SINCE 2018</small>
          </span>
          <span className="landing-art-caption">
            <MapPin size={13} /> Bagong Sikat Science City of Muñoz
          </span>
        </div>
      </section>

      <section className="landing-booking-rail">
        <div>
          <span className="micro-label">Start with a day</span>
          <strong>Your bike is waiting.</strong>
        </div>
        <div className="landing-rail-detail">
          <span>
            <CalendarDays size={16} /> Today, {formatDateLabel(todayIso())}
          </span>
          <span>
            <Clock3 size={16} />{" "}
            Daily from {formatPeso(50)}
          </span>
          <span>
            <MapPin size={16} /> Bagong Sikat
          </span>
        </div>
        <button className="secondary-button landing-rail-button" onClick={() => onBook()}>
          Check availability <ArrowUpRight size={14} />
        </button>
      </section>

      <section className="landing-fleet" id="landing-fleet">
        <div className="landing-section-head">
          <div>
            <span className="landing-eyebrow">
              <span className="eyebrow-rule" /> The fleet
            </span>
            <h2>
              Choose your <em>kind</em>
              <br />
              of day.
            </h2>
          </div>
          <div>
            <p>
              Three ways to move through the city. The bikes online are a share of
              the fleet — if they’re booked, come to the counter and we’ll see what’s
              free.
            </p>
            <a href="#landing-way" className="underlined-link">
              Find your route <ArrowUpRight size={13} />
            </a>
          </div>
        </div>

        {error ? (
          <AsyncNote tone="error" message={error} onRetry={reload} />
        ) : (
          <div className="landing-fleet-grid">
            <div className="landing-bike-list">
              {BIKE_TYPES.map((type, index) => {
                const entry = summary.get(type);
                return (
                  <button
                    key={type}
                    className={activeType === type ? "landing-bike-tab active" : "landing-bike-tab"}
                    onClick={() => setActiveType(type)}
                  >
                    <span className="landing-bike-no">0{index + 1}</span>
                    <span>
                      <small>{TYPE_COPY[type].tagline}</small>
                      <strong>{BIKE_TYPE_LABELS[type]}</strong>
                    </span>
                    <span className="landing-bike-price">
                      {loading ? "…" : entry ? formatPeso(entry.from) : "—"}
                      <small>/ day</small>
                    </span>
                    <ArrowUpRight size={15} />
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="landing-feature-bike"
              onClick={() => onBook(activeType)}
            >
              <img
                src={TYPE_COPY[activeType].photo}
                alt={BIKE_TYPE_LABELS[activeType]}
              />
              <div className="landing-feature-copy">
                <span className="bike-kind">{TYPE_COPY[activeType].tagline}</span>
                <h3>{BIKE_TYPE_LABELS[activeType]}</h3>
                <p>{TYPE_COPY[activeType].blurb}</p>
                {!loading && (
                  <span className="micro-label">
                    {current
                      ? `${current.count} in the fleet`
                      : "None in the fleet yet"}
                  </span>
                )}
                <span className="primary-button">
                  Reserve a bike <ArrowUpRight size={14} />
                </span>
              </div>
            </button>
          </div>
        )}
      </section>

      <section className="landing-way" id="landing-way">
        <div className="landing-way-copy">
          <span className="landing-eyebrow">
            <span className="eyebrow-rule" /> A slower way through the city
          </span>
          <h2>
            Less planning.
            <br />
            <em>More noticing.</em>
          </h2>
          <p>
            We keep the process simple, the bikes comfortable, and the best routes
            close at hand.
          </p>
          <div className="landing-route-row">
            <div>
              <strong>01</strong>
              <span>
                Lingap loop
                <br />
                <small>35 minutes · easy</small>
              </span>
            </div>
            <div>
              <strong>02</strong>
              <span>
                Oval loop
                <br />
                <small>40 minutes · easy</small>
              </span>
            </div>
            <div>
              <strong>03</strong>
              <span>
                CLSU Loop
                <br />
                <small>2 hours · chill</small>
              </span>
            </div>
          </div>
        </div>
        <div className="landing-way-card">
          <div className="landing-route-illustration">
            <img src={lingapRouteCard} alt="Lingap loop route through Muñoz" />
          </div>
          <span className="micro-label">Route card</span>
          <strong>Lingap loop</strong>
          <span>Ask us at the shop for today's favorite loop.</span>
        </div>
      </section>

      <section className="landing-visit">
        <div>
          <span className="landing-eyebrow">
            <span className="eyebrow-rule" /> Come find us
          </span>
          <h2>
            Meet us near
            <br />
            <em>CLSU.</em>
          </h2>
        </div>
        <div className="landing-visit-meta">
          <span>
            <MapPin size={16} /> {SHOP_ADDRESS}
          </span>
          <span>
            <Clock3 size={16} /> Every day · 8am—7pm
          </span>
          <span>
            <BikeIcon size={16} /> Walk-ins welcome, even when the site looks full.
          </span>
          <button className="primary-button" onClick={() => onBook()}>
            Book a bike <ArrowUpRight size={14} />
          </button>
          <a
            className="quiet-link"
            href={SHOP_MAPS_URL}
            target="_blank"
            rel="noreferrer"
          >
            Open in Google Maps <ArrowUpRight size={14} />
          </a>
          <a className="quiet-link" href="/privacy-policy/">
            Privacy policy
          </a>
          <a className="quiet-link" href="/terms/">
            Terms
          </a>
        </div>
        <CLSULocationMap />
      </section>
    </main>
  );
}

function CLSULocationMap() {
  return (
    <div className="clsu-map-shell">
      <iframe
        className="clsu-map"
        src={SHOP_MAPS_EMBED_URL}
        title={`Google Maps location for ${SHOP_ADDRESS}`}
        loading="lazy"
        allowFullScreen
        referrerPolicy="no-referrer-when-downgrade"
      />
      <a
        className="clsu-map-pin-card"
        href={SHOP_MAPS_URL}
        target="_blank"
        rel="noreferrer"
        aria-label="Open Muñoz Bike Rental in Google Maps"
      >
        <span className="clsu-pin-mark">
          <MapPin size={15} fill="currentColor" />
        </span>
        <span>
          <strong>Muñoz Bike Rental</strong>
          <small>{SHOP_ADDRESS}</small>
        </span>
        <ArrowUpRight size={14} />
      </a>
    </div>
  );
}

// =============================================================================
// Catalogue
// =============================================================================

function SelectionView({
  cart,
  setCart,
  stylePage,
  setStylePage,
  pickupDate,
  setPickupDate,
  rate,
  onContinue,
}: {
  cart: Bike[];
  setCart: React.Dispatch<React.SetStateAction<Bike[]>>;
  stylePage: BikeType | null;
  setStylePage: (type: BikeType | null) => void;
  pickupDate: string | null;
  setPickupDate: (date: string | null) => void;
  rate: RateSelected;
  onContinue: () => void;
}) {
  const { data: bikes, loading, error, reload } = useBikes(pickupDate, rate);
  const [dateModalOpen, setDateModalOpen] = useState(false);
  const [dateMode, setDateMode] = useState<"today" | "reserve">("today");
  const [draftDate, setDraftDate] = useState(todayIso());
  const [pendingBike, setPendingBike] = useState<Bike | null>(null);

  const byType = useMemo(() => {
    const map = new Map<BikeType, Bike[]>();
    for (const type of BIKE_TYPES) map.set(type, []);
    for (const bike of bikes ?? []) map.get(bike.type)?.push(bike);
    return map;
  }, [bikes]);

  const isInCart = (id: string) => cart.some((item) => item.id === id);
  const cartTotal = cart.reduce((sum, item) => sum + rateFor(item, rate), 0);

  const openDatePrompt = (bike: Bike | null = null) => {
    setPendingBike(bike);
    setDateMode(pickupDate && pickupDate !== todayIso() ? "reserve" : "today");
    setDraftDate(pickupDate ?? todayIso());
    setDateModalOpen(true);
  };

  const addToBooking = (bike: Bike) => {
    if (!pickupDate) {
      openDatePrompt(bike);
      return;
    }
    setCart((current) =>
      current.some((item) => item.id === bike.id) ? current : [...current, bike],
    );
  };

  const removeFromBooking = (bike: Bike) =>
    setCart((current) => current.filter((item) => item.id !== bike.id));

  const confirmDates = () => {
    const next = dateMode === "today" ? todayIso() : draftDate;
    setPickupDate(next);
    if (pendingBike) {
      setCart((current) =>
        current.some((item) => item.id === pendingBike.id)
          ? current
          : [...current, pendingBike],
      );
    }
    setPendingBike(null);
    setDateModalOpen(false);
  };

  const dateLabel = pickupDate ? `Pick up · ${formatDateLabel(pickupDate)}` : null;

  const datePrompt = dateModalOpen && (
    <div
      className="booking-date-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) setDateModalOpen(false);
      }}
    >
      <div
        className="booking-date-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="booking-date-title"
      >
        <button
          className="booking-date-close"
          onClick={() => setDateModalOpen(false)}
          aria-label="Close date prompt"
        >
          <X size={17} />
        </button>
        <span className="landing-eyebrow">
          <span className="eyebrow-rule" /> Plan your ride
        </span>
        <h2 id="booking-date-title">When are you riding?</h2>
        <p>
          {pendingBike
            ? `Choose a pickup date before adding ${pendingBike.name} to your group booking.`
            : "Set a pickup date so we can check the fleet against it."}
        </p>
        <div className="date-prompt-options">
          <button
            className={dateMode === "today" ? "date-prompt-option active" : "date-prompt-option"}
            onClick={() => setDateMode("today")}
          >
            <span className="choice-radio" />
            <span>
              <strong>Book today</strong>
              <small>
                {formatDateLabel(todayIso())} · {formatTimeLabel("08:00")}–
                {formatTimeLabel("19:00")}
              </small>
            </span>
          </button>
          <button
            className={dateMode === "reserve" ? "date-prompt-option active" : "date-prompt-option"}
            onClick={() => setDateMode("reserve")}
          >
            <span className="choice-radio" />
            <span>
              <strong>Reserve dates</strong>
              <small>Choose your pickup date</small>
            </span>
          </button>
        </div>
        {dateMode === "reserve" && (
          <div className="date-prompt-fields single-date-field">
            <label>
              Pick up date
              <input
                type="date"
                value={draftDate}
                min={todayIso()}
                onChange={(event) => setDraftDate(event.target.value)}
              />
            </label>
          </div>
        )}
        <button className="primary-button full-button" onClick={confirmDates}>
          {pendingBike ? `Add ${pendingBike.name} to group booking` : "Show availability"}{" "}
          <ArrowRight size={15} />
        </button>
        <span className="modal-note">
          Availability is checked against live reservations for the date you choose.
        </span>
      </div>
    </div>
  );

  if (!stylePage) {
    return (
      <main id="main" className="style-page">
        <div className="style-page-head">
          <div>
            <span className="landing-eyebrow">
              <span className="eyebrow-rule" /> Step 01 · Choose a bike style
            </span>
            <h1>
              Find your
              <br />
              <em>kind</em> of ride.
            </h1>
            <p>
              Explore the bikes you can reserve online. Choose a style, then pick
              one. More bikes stay at the counter if this list is full.
            </p>
            <WalkInFleetNote />
          </div>
          <div className="style-cart-summary">
            <span className="micro-label">Your group booking</span>
            <strong>
              {cart.length} bike{cart.length === 1 ? "" : "s"}
            </strong>
            <span>{dateLabel ?? "Choose a pickup date first"}</span>
          </div>
          <button className="style-date-button" onClick={() => openDatePrompt()}>
            <CalendarDays size={15} />
            <span>{pickupDate ? "Change pickup date" : "Choose pickup date"}</span>
            <ArrowUpRight size={14} />
          </button>
        </div>
        {datePrompt}
        {error && <AsyncNote tone="error" message={error} onRetry={reload} />}
        <div className="style-page-list">
          {BIKE_TYPES.map((type, index) => {
            const count = byType.get(type)?.length ?? 0;
            const free = byType.get(type)?.filter((bike) => bike.available).length ?? 0;
            const availabilityLabel = loading
              ? "Loading fleet…"
              : pickupDate && free === 0 && count > 0
                ? `0 of ${count} online · more at the counter`
                : pickupDate
                  ? `${free} of ${count} available`
                  : `View ${count} bike${count === 1 ? "" : "s"}`;
            return (
              <button
                key={type}
                className={`style-page-card ${TYPE_COPY[type].tint}`}
                onClick={() => setStylePage(type)}
              >
                <div className="style-page-image">
                  <img src={TYPE_COPY[type].photo} alt={BIKE_TYPE_LABELS[type]} />
                  <span className="selection-number">0{index + 1}</span>
                  <span className="style-page-arrow">
                    <ArrowUpRight size={17} />
                  </span>
                </div>
                <div className="style-page-copy">
                  <span className="bike-kind">{TYPE_COPY[type].tagline}</span>
                  <h2>{BIKE_TYPE_LABELS[type]}</h2>
                  <p>{TYPE_COPY[type].blurb}</p>
                  <span className="style-page-link">
                    {availabilityLabel} <ArrowRight size={14} />
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </main>
    );
  }

  const bikesOfType = byType.get(stylePage) ?? [];
  const onlineBooked =
    Boolean(pickupDate) &&
    bikesOfType.length > 0 &&
    bikesOfType.every((bike) => !bike.available);

  return (
    <>
      <main id="main" className="selection-page">
        <div className="selection-intro">
          <span className="landing-eyebrow">
            <span className="eyebrow-rule" /> Step 02 · {BIKE_TYPE_LABELS[stylePage]}
          </span>
          <h1>
            Choose your
            <br />
            <em>bike.</em>
          </h1>
          <p>
            Add one or build a group booking without leaving the catalogue.
          </p>
          <WalkInFleetNote />
          <button className="selection-back" onClick={() => setStylePage(null)}>
            <ArrowRight size={15} /> Back to bike styles
          </button>
        </div>

        <div className="selection-content">
          <div className="selection-topline">
            <span>
              {BIKE_TYPE_LABELS[stylePage]} ·{" "}
              {dateLabel ?? "Browse base rates"}
            </span>
            <button className="change-dates-link" onClick={() => openDatePrompt()}>
              {pickupDate ? "Change dates" : "Choose dates"} <ArrowUpRight size={13} />
            </button>
          </div>

          {error ? (
            <AsyncNote tone="error" message={error} onRetry={reload} />
          ) : loading ? (
            <div className="catalog-skeleton">
              <span />
              <span />
              <span />
            </div>
          ) : bikesOfType.length === 0 ? (
            <AsyncNote message="No bikes of this style are listed online yet. Walk in — we keep more at the counter." />
          ) : (
            <>
            {onlineBooked && (
              <WalkInFleetNote message={WALK_IN_FULLY_BOOKED_NOTE} />
            )}
            <div className="selection-grid inventory-grid">
              {bikesOfType.map((bike, index) => {
                const selected = isInCart(bike.id);
                const blocked = !bike.available;
                return (
                  <button
                    type="button"
                    key={bike.id}
                    className={`selection-card ${TYPE_COPY[bike.type].tint} ${
                      selected ? "selected" : ""
                    } ${blocked ? "is-unavailable" : ""}`}
                    disabled={blocked}
                    onClick={() => {
                      if (selected) removeFromBooking(bike);
                      else addToBooking(bike);
                    }}
                  >
                    <div className="selection-card-image">
                      <BikeArt type={bike.type} imageUrl={bike.image_url} alt={bike.name} />
                      {blocked && (
                        <span className="unavailable-chip">
                          {bike.status === "maintenance" ? "In maintenance" : "Booked"}
                        </span>
                      )}
                      {selected && (
                        <span className="selected-chip">
                          <Check size={12} /> In group booking
                        </span>
                      )}
                      <span className="selection-number">
                        {String(index + 1).padStart(2, "0")}
                      </span>
                    </div>
                    <div className="selection-card-copy">
                      <span className="bike-kind">{BIKE_TYPE_LABELS[bike.type]}</span>
                      <h2>{bike.name}</h2>
                      <p>
                        {rate === "weekly" && bike.weekly_rate === null
                          ? "No weekly rate for this bike."
                          : "Ready to ride"}
                      </p>
                      <div>
                        <strong>{formatPeso(rateFor(bike, rate))}</strong>
                        <small> / {rate === "weekly" ? "week" : "day"}</small>
                        <span className={selected ? "cart-action added" : "cart-action"}>
                          {selected ? (
                            <>
                              <Check className="cart-action-check" size={14} /> Added
                            </>
                          ) : blocked ? (
                            "Unavailable"
                          ) : (
                            "+ Add to Group Booking"
                          )}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
            </>
          )}

          <div className="selection-footer booking-summary-sticky">
            <div>
              <span className="micro-label">Booking summary</span>
              <strong>
                {cart.length
                  ? `${cart.length} bike${cart.length > 1 ? "s" : ""} · ${formatPeso(
                      cartTotal,
                    )} / ${rate === "weekly" ? "week" : "day"}`
                  : "Browse the fleet first"}
              </strong>
              <span>
                {dateLabel
                  ? `${dateLabel} · ${cart.length} selection${cart.length === 1 ? "" : "s"}`
                  : "Choose Book today or Reserve dates when adding your first bike."}
              </span>
            </div>
            <button className="primary-button" disabled={!cart.length} onClick={onContinue}>
              Continue with {cart.length} bike{cart.length === 1 ? "" : "s"}{" "}
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
      </main>
      {datePrompt}
    </>
  );
}

// =============================================================================
// Booking + My rides
// =============================================================================

function CustomerSidebar({
  screen,
  setScreen,
  rideCount,
}: {
  screen: string;
  setScreen: (screen: string) => void;
  rideCount: number;
}) {
  const { profile } = useAuth();
  return (
    <aside className="app-sidebar customer-sidebar">
      <div className="sidebar-intro">
        <span className="micro-label">Your account</span>
        <strong>{profile?.name || profile?.email || "Guest"}</strong>
        <span>
          {profile?.created_at
            ? `Member since ${new Date(profile.created_at).getFullYear()}`
            : "Welcome"}
        </span>
      </div>
      <div className="sidebar-nav-label">Menu</div>
      <button
        className={screen === "booking" ? "sidebar-link active" : "sidebar-link"}
        onClick={() => setScreen("booking")}
      >
        <CalendarDays size={17} /> Book a bike
      </button>
      <button
        className={screen === "rides" ? "sidebar-link active" : "sidebar-link"}
        onClick={() => setScreen("rides")}
      >
        <BikeIcon size={17} /> My rides
        {rideCount > 0 && <span className="nav-count">{rideCount}</span>}
      </button>
      <div className="sidebar-bottom">
        <div className="sidebar-help">
          <ShieldCheck size={17} />
          <span>
            <strong>Need a hand?</strong>
            <small>Ask us at the counter</small>
          </span>
        </div>
      </div>
    </aside>
  );
}

function CustomerView({
  cart,
  setCart,
  pickupDate,
  setPickupDate,
  pickupTime,
  setPickupTime,
  rate,
  setRate,
  screen,
  setScreen,
  onBrowse,
}: {
  cart: Bike[];
  setCart: React.Dispatch<React.SetStateAction<Bike[]>>;
  pickupDate: string | null;
  setPickupDate: (date: string | null) => void;
  pickupTime: string;
  setPickupTime: (time: string) => void;
  rate: RateSelected;
  setRate: (rate: RateSelected) => void;
  screen: string;
  setScreen: (screen: string) => void;
  onBrowse: () => void;
}) {
  const { profile } = useAuth();
  const bookings = useMyBookings();
  const [step, setStepValue] = useState(1);
  // Direction drives the step slide: Next/forward from the right, Back from the left.
  const [stepDir, setStepDir] = useState<"forward" | "back">("forward");
  const setStep = (next: number) => {
    setStepDir(next >= step ? "forward" : "back");
    setStepValue(next);
  };
  const [payment, setPayment] = useState<PaymentMethod>("cash");
  const [receiptUrl, setReceiptUrl] = useState("");
  const [receiptName, setReceiptName] = useState("");
  const [uploadingReceipt, setUploadingReceipt] = useState(false);
  const [referenceNumber, setReferenceNumber] = useState("");
  const [waiver, setWaiver] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [showReservationConfirm, setShowReservationConfirm] = useState(false);
  const [confirmed, setConfirmed] = useState<Booking | null>(null);

  const total = cart.reduce((sum, bike) => sum + rateFor(bike, rate), 0);
  const weeklyUnavailable = cart.some((bike) => bike.weekly_rate === null);
  const weeklyWrongDay = Boolean(pickupDate) && !isWeeklyStartDay(pickupDate!);
  const activeRides =
    bookings.data?.filter((booking) =>
      booking.rentals.some((rental) =>
        ["reserved", "active", "overdue"].includes(rental.status),
      ),
    ) ?? [];

  const onReceiptFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.warning("Use a receipt image", { description: "PNG, JPG, or WEBP." });
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.warning("Image is too large", { description: "Keep it under 8 MB." });
      return;
    }
    setUploadingReceipt(true);
    try {
      const { url } = await api.uploadReceipt(file);
      setReceiptUrl(url);
      setReceiptName(file.name);
    } catch (cause) {
      setReceiptUrl("");
      setReceiptName("");
      toast.error("Receipt upload failed", {
        description:
          cause instanceof ApiError ? cause.message : "Could not upload the image.",
      });
    } finally {
      setUploadingReceipt(false);
    }
  };

  const submit = async () => {
    if (!pickupDate) {
      toast.warning("Choose a pickup date first");
      setStep(1);
      return;
    }
    if (!pickupTime) {
      toast.warning("Choose an estimated pickup time");
      setStep(1);
      return;
    }
    if (rate === "weekly" && weeklyWrongDay) {
      toast.warning(WEEKLY_START_RULE, { description: "Pick a Sunday or Monday, or use the daily rate." });
      setStep(1);
      return;
    }
    setSubmitting(true);
    try {
      const booking = await api.createBooking({
        bikes: cart.map((bike) => ({ bike_id: bike.id })),
        expected_pickup_date: pickupDate,
        expected_pickup_time: pickupTime,
        rate_selected: rate,
        payment_method: payment,
        gcash_ref_no: payment === "gcash" ? referenceNumber.trim() : null,
        gcash_receipt_url: payment === "gcash" ? receiptUrl.trim() : null,
        waiver_version: WAIVER_VERSION,
      });
      setConfirmed(booking);
      setCart([]);
      bookings.reload();
      toast.success("Reservation submitted", {
        description: booking.booking_ref
          ? `Reference ${booking.booking_ref}`
          : "We'll have your bike ready.",
      });
    } catch (cause) {
      const message =
        cause instanceof ApiError ? cause.message : "Could not create the booking.";
      toast.error("Booking failed", { description: message });
      // A 409 means someone took the bike while the form was open, so the
      // catalogue the customer is looking at is stale.
      if (cause instanceof ApiError && cause.status === 409) setStep(1);
    } finally {
      setSubmitting(false);
    }
  };

  const next = () => {
    if (step === 1 && !pickupDate) {
      toast.warning("Choose a pickup date first");
      return;
    }
    if (step === 1 && !pickupTime) {
      toast.warning("Choose an estimated pickup time");
      return;
    }
    if (step === 2 && rate === "weekly" && weeklyWrongDay) {
      toast.warning(WEEKLY_START_RULE, { description: "Pick a Sunday or Monday, or use the daily rate." });
      return;
    }
    if (step === 3 && !waiver) {
      toast.warning("Accept the waiver", {
        description: "You must accept the waiver and Terms to continue.",
      });
      return;
    }
    if (step === 4 && payment === "gcash") {
      if (uploadingReceipt) {
        toast.warning("Receipt is still uploading");
        return;
      }
      if (!receiptUrl.trim() || !referenceNumber.trim()) {
        toast.warning("Add your GCash proof", {
          description: "A receipt photo and reference number are both required.",
        });
        return;
      }
    }
    if (step < 5) setStep(step + 1);
    else setShowReservationConfirm(true);
  };

  if (screen === "rides") {
    return (
      <div className="product-layout">
        <CustomerSidebar screen={screen} setScreen={setScreen} rideCount={activeRides.length} />
        <main id="main" className="product-main">
          <MyRides bookings={bookings} onBookAnother={() => setScreen("booking")} />
        </main>
      </div>
    );
  }

  if (confirmed) {
    return (
      <div className="product-layout">
        <CustomerSidebar screen={screen} setScreen={setScreen} rideCount={activeRides.length} />
        <main id="main" className="product-main">
          <div className="flow-card">
            <div className="step-panel confirmation-panel">
              <span className="confirmation-icon">
                <CheckCircle2 size={27} />
              </span>
              <span className="step-overline">Reservation submitted</span>
              <h2>{confirmed.booking_ref ?? "Your booking is in."}</h2>
              <p>
                The owner will review and confirm your reservation.{" "}
                {confirmed.payment_method === "cash"
                  ? "Pay the exact total in cash at Bagong Sikat after confirmation."
                  : "Your GCash receipt will also be verified by staff."}
              </p>
              <div className="review-list">
                <div>
                  <span>Pickup</span>
                  <strong>
                    {formatPickupLabel(
                      confirmed.expected_pickup_date,
                      confirmed.expected_pickup_time,
                    )}
                  </strong>
                </div>
                <div>
                  <span>Bikes</span>
                  <strong>{confirmed.rentals.length}</strong>
                </div>
                <div>
                  <span>Rate</span>
                  <strong>{confirmed.rate_selected === "weekly" ? "Weekly" : "Daily"}</strong>
                </div>
                <div>
                  <span>Payment</span>
                  <strong>{PAYMENT_STATUS_LABELS[confirmed.payment_status]}</strong>
                </div>
              </div>
              <div className="total-row">
                <span>Total</span>
                <strong>{formatPeso(confirmed.total_price)}</strong>
              </div>
              <p className="confirmation-cancel-note">
                You can cancel this reservation any time before pickup.
              </p>
              <div className="ride-actions">
                <button
                  className="primary-button"
                  onClick={() => {
                    setConfirmed(null);
                    setStep(1);
                    setScreen("rides");
                  }}
                >
                  View my rides <ArrowUpRight size={15} />
                </button>
                <button
                  className="ghost-action"
                  onClick={() => {
                    setConfirmed(null);
                    setStep(1);
                    onBrowse();
                  }}
                >
                  Book another ride
                </button>
                {canCancelBooking(confirmed) && (
                  <CancelRideButton
                    booking={confirmed}
                    onDone={() => {
                      setConfirmed(null);
                      setStep(1);
                      setScreen("rides");
                      bookings.reload();
                    }}
                  />
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="product-layout">
      <CustomerSidebar screen={screen} setScreen={setScreen} rideCount={activeRides.length} />
      <main id="main" className="product-main">
        <div className="page-heading">
          <div>
            <span className="micro-label">New reservation</span>
            <h1>Book your ride.</h1>
            <p>Set your date, choose your rate, and we'll have it waiting at the counter.</p>
          </div>
          <Pill tone="sage">
            <span className="status-dot" /> {cart.length} bike
            {cart.length === 1 ? "" : "s"} in cart
          </Pill>
        </div>

        {cart.length === 0 ? (
          <div className="flow-card">
            <div className="step-panel">
              <div className="step-panel-head">
                <div>
                  <span className="step-overline">Nothing selected yet</span>
                  <h2>Pick your bikes first.</h2>
                  <p>Head to the catalogue and add one or more bikes to this booking.</p>
                </div>
                <BikeIcon size={23} />
              </div>
              <button className="primary-button" onClick={onBrowse}>
                Browse the fleet <ArrowRight size={16} />
              </button>
            </div>
          </div>
        ) : (
          <div className="flow-layout">
            <section className="flow-card" data-step-dir={stepDir}>
              <div className="flow-steps">
                {(
                  [
                    ["Date", "Date"],
                    ["Rate", "Rate"],
                    ["Your details", "Details"],
                    ["Payment", "Pay"],
                    ["Confirm", "Done"],
                  ] as const
                ).map(([label, short], index) => (
                  <button
                    key={label}
                    className={
                      step === index + 1
                        ? "flow-step current"
                        : step > index + 1
                          ? "flow-step done"
                          : "flow-step"
                    }
                    onClick={() => setStep(index + 1)}
                  >
                    <span>{step > index + 1 ? <Check size={12} /> : index + 1}</span>
                    <small>
                      <span className="step-label-full">{label}</span>
                      <span className="step-label-short">{short}</span>
                    </small>
                  </button>
                ))}
              </div>

              {step === 1 && (
                <div className="step-panel">
                  <div className="step-panel-head">
                    <div>
                      <span className="step-overline">Step 01 / 05</span>
                      <h2>When are you riding?</h2>
                      <p>
                        Pick a date and an estimated arrival. Return time is set at the
                        counter. Renting for a week? Weekly rentals start on a Sunday or
                        Monday.
                      </p>
                    </div>
                    <CalendarDays size={23} />
                  </div>
                  <div className="date-choice-grid">
                    <button
                      className={pickupDate === todayIso() ? "date-choice selected" : "date-choice"}
                      onClick={() => setPickupDate(todayIso())}
                    >
                      <span className="choice-radio" />
                      <div>
                        <small>Book today</small>
                        <strong>{formatDateLabel(todayIso())}</strong>
                        <span>Estimated {formatTimeLabel(pickupTime)}</span>
                      </div>
                    </button>
                    <label
                      className={
                        pickupDate && pickupDate !== todayIso()
                          ? "date-choice selected"
                          : "date-choice"
                      }
                    >
                      <span className="choice-radio" />
                      <div>
                        <small>Reserve for later</small>
                        <input
                          type="date"
                          value={pickupDate ?? ""}
                          min={todayIso()}
                          onChange={(event) => setPickupDate(event.target.value || null)}
                        />
                      </div>
                      <CalendarDays size={18} />
                    </label>
                  </div>
                  <div className="field-row">
                    <div className="field-block">
                      <span className="field-label">Pick up at</span>
                      <span className="select-field">
                        <MapPin size={16} /> Bagong Sikat
                      </span>
                    </div>
                    <div className="field-block">
                      <label htmlFor="pickup-time">Estimated pickup</label>
                      <div className="select-field">
                        <Clock3 size={16} />
                        <select
                          id="pickup-time"
                          value={pickupTime}
                          onChange={(event) => setPickupTime(event.target.value)}
                        >
                          {PICKUP_TIME_SLOTS.map((slot) => (
                            <option key={slot} value={slot}>
                              {formatTimeLabel(slot)}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {step === 2 && (
                <div className="step-panel rate-only-panel">
                  <div className="step-panel-head">
                    <div>
                      <span className="step-overline">Step 02 / 05</span>
                      <h2>Choose your rate.</h2>
                      <p>One rate applies to every bike in this booking.</p>
                    </div>
                    <Clock3 size={23} />
                  </div>
                  <div className="rate-choice-stack">
                    <button
                      className={rate === "daily" ? "rate-choice selected" : "rate-choice"}
                      onClick={() => setRate("daily")}
                    >
                      <span className="choice-radio" />
                      <span>
                        <strong>Daily rate</strong>
                        <small>Best for a single day around the city</small>
                      </span>
                      <b>
                        {formatPeso(
                          cart.reduce((sum, bike) => sum + toAmount(bike.daily_rate), 0),
                        )}
                      </b>
                    </button>
                    <button
                      className={rate === "weekly" ? "rate-choice selected" : "rate-choice"}
                      disabled={weeklyUnavailable || weeklyWrongDay}
                      onClick={() => setRate("weekly")}
                    >
                      <span className="choice-radio" />
                      <span>
                        <strong>Weekly rate</strong>
                        <small>
                          {weeklyUnavailable
                            ? "One of your bikes has no weekly rate"
                            : weeklyWrongDay
                              ? `Starts Sunday or Monday only. Your pickup is ${formatDateLabel(pickupDate!)}.`
                              : "7 days, starting Sunday or Monday"}
                        </small>
                      </span>
                      <b>
                        {weeklyUnavailable
                          ? "—"
                          : formatPeso(
                              cart.reduce((sum, bike) => sum + toAmount(bike.weekly_rate), 0),
                            )}
                      </b>
                    </button>
                  </div>
                  <div className="rate-cart-note">
                    <BikeIcon size={16} />
                    <span>
                      <strong>
                        {cart.length} bike{cart.length === 1 ? "" : "s"} in this booking
                      </strong>
                      <small>
                        All of them use the {rate === "weekly" ? "weekly" : "daily"} rate.
                      </small>
                    </span>
                  </div>
                </div>
              )}

              {step === 3 && (
                <div className="step-panel">
                  <div className="step-panel-head">
                    <div>
                      <span className="step-overline">Step 03 / 05</span>
                      <h2>Tell us who is riding.</h2>
                      <p>Your name must match the physical ID presented at pickup.</p>
                    </div>
                    <UserRound size={23} />
                  </div>
                  <div className="form-grid">
                    <div className="field-block full">
                      <label>Full government name</label>
                      <div className="input-field">
                        <UserRound size={16} />
                        <span>{profile?.name || "—"}</span>
                      </div>
                      <small className="field-note">
                        <FileCheck2 size={13} /> Must match the physical ID presented at pickup.
                      </small>
                    </div>
                    <div className="field-block">
                      <label>Email address</label>
                      <div className="input-field">
                        <span>{profile?.email || "—"}</span>
                      </div>
                    </div>
                  </div>
                  <div className={waiver ? "check-row checked" : "check-row"}>
                    <label className="waiver-checkbox">
                      <input
                        type="checkbox"
                        checked={waiver}
                        onChange={(event) => setWaiver(event.target.checked)}
                        aria-label="Accept the Liability Waiver and Terms of Service"
                      />
                      <span className="fake-check">{waiver && <Check size={12} />}</span>
                    </label>
                    <span>
                      I agree to the{" "}
                      <a
                        href="/terms/#liability-waiver"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Liability Waiver
                      </a>{" "}
                      and{" "}
                      <a
                        href="/terms/"
                        target="_blank"
                        rel="noreferrer"
                      >
                        Terms of Service
                      </a>{" "}
                      (v{WAIVER_VERSION}).
                    </span>
                  </div>
                </div>
              )}

              {step === 4 && (
                <div className="step-panel">
                  <div className="step-panel-head">
                    <div>
                      <span className="step-overline">Step 04 / 05</span>
                      <h2>How would you like to pay?</h2>
                      <p>
                        Every booking needs one exact full payment. No partial amounts, no
                        change.
                      </p>
                    </div>
                    <WalletCards size={23} />
                  </div>
                  <div className="payment-options">
                    <button
                      className={payment === "cash" ? "payment-option selected" : "payment-option"}
                      onClick={() => setPayment("cash")}
                    >
                      <span className="payment-radio" />
                      <span>
                        <strong>Cash at pickup</strong>
                        <small>Pay the exact total when you arrive at the counter.</small>
                      </span>
                      <span className="payment-icon">
                        <WalletCards size={18} />
                      </span>
                    </button>
                    <button
                      className={payment === "gcash" ? "payment-option selected" : "payment-option"}
                      onClick={() => setPayment("gcash")}
                    >
                      <span className="payment-radio" />
                      <span>
                        <strong>GCash</strong>
                        <small>Send the exact total, then submit your proof.</small>
                      </span>
                      <span className="payment-icon">
                        <CreditCard size={18} />
                      </span>
                    </button>
                  </div>
                  {payment === "gcash" && (
                    <div className="gcash-preview">
                      <div className="fake-qr">QR</div>
                      <div className="gcash-proof-fields">
                        <span className="micro-label">GCash payment</span>
                        <strong>Send, then submit proof</strong>
                        <p>
                          Amount due: <b>{formatPeso(total)}</b>
                        </p>
                        <label
                          className={
                            receiptUrl ? "upload-proof uploaded" : "upload-proof"
                          }
                        >
                          <input
                            type="file"
                            accept="image/*"
                            disabled={uploadingReceipt}
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              event.target.value = "";
                              void onReceiptFile(file);
                            }}
                          />
                          <span>
                            {uploadingReceipt ? (
                              "Uploading…"
                            ) : receiptUrl ? (
                              <>
                                <FileCheck2 size={14} /> {receiptName || "Receipt uploaded"}
                              </>
                            ) : (
                              "Upload GCash receipt"
                            )}
                          </span>
                        </label>
                        {receiptUrl && (
                          <img
                            className="receipt-thumb"
                            src={receiptUrl}
                            alt="Uploaded GCash receipt"
                          />
                        )}
                        <label className="reference-field">
                          <span>GCash reference number</span>
                          <input
                            value={referenceNumber}
                            onChange={(event) => setReferenceNumber(event.target.value)}
                            placeholder="e.g. 801234567890"
                          />
                        </label>
                        <small className="proof-required">
                          A receipt photo and reference number are both required.
                        </small>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {step === 5 && (
                <div className="step-panel confirmation-panel">
                  <span className="confirmation-icon">
                    <CheckCircle2 size={27} />
                  </span>
                  <span className="step-overline">Step 05 / 05</span>
                  <h2>Review your reservation.</h2>
                  <p>One last look before we hold your bikes at the counter.</p>
                  <div className="review-list">
                    <div>
                      <span>Bikes</span>
                      <strong>{cart.map((bike) => bike.name).join(", ")}</strong>
                    </div>
                    <div>
                      <span>Pickup</span>
                      <strong>
                        {pickupDate
                          ? formatPickupLabel(pickupDate, pickupTime)
                          : "Not set"}
                      </strong>
                    </div>
                    <div>
                      <span>Rider</span>
                      <strong>{profile?.name || profile?.email || "—"}</strong>
                    </div>
                    <div>
                      <span>Payment</span>
                      <strong>
                        {payment === "cash" ? "Cash at pickup" : "GCash · pending verification"}
                      </strong>
                    </div>
                  </div>
                  <div className="total-row">
                    <span>Total</span>
                    <strong>{formatPeso(total)}</strong>
                  </div>
                </div>
              )}

              <div className="flow-footer">
                <button
                  className="back-button"
                  disabled={step === 1 || submitting}
                  onClick={() => setStep(Math.max(1, step - 1))}
                >
                  Back
                </button>
                <button
                  className="primary-button"
                  onClick={next}
                  disabled={submitting || uploadingReceipt}
                >
                  {submitting
                    ? "Confirming…"
                    : uploadingReceipt
                      ? "Uploading…"
                      : step === 5
                        ? "Confirm reservation"
                        : "Continue"}
                  <ArrowRight size={16} />
                </button>
              </div>
            </section>

            <aside className="summary-card">
              <div className="summary-top">
                <div>
                  <span className="micro-label">Your ride</span>
                  <strong className="summary-cart-count">
                    {cart.length} bike{cart.length === 1 ? "" : "s"} selected
                  </strong>
                </div>
                <button onClick={onBrowse} aria-label="Edit selection">
                  <MoreHorizontal size={17} />
                </button>
              </div>
              <div className="summary-cart-list">
                {cart.map((bike) => (
                  <div className="summary-cart-item" key={bike.id}>
                    <div className="summary-cart-thumb">
                      <BikeArt type={bike.type} imageUrl={bike.image_url} alt={bike.name} />
                    </div>
                    <div className="summary-cart-copy">
                      <span className="bike-kind">{BIKE_TYPE_LABELS[bike.type]}</span>
                      <strong>{bike.name}</strong>
                      <small>Ready to ride</small>
                    </div>
                    <b>{formatPeso(rateFor(bike, rate))}</b>
                  </div>
                ))}
              </div>
              <div className="summary-details">
                <div>
                  <span>Pickup</span>
                  <strong>
                    {pickupDate ? formatPickupLabel(pickupDate, pickupTime) : "Choose a date"}
                  </strong>
                  <small>Bagong Sikat</small>
                </div>
                <div>
                  <span>Rate</span>
                  <strong>{rate === "weekly" ? "Weekly" : "Daily"}</strong>
                  <small>
                    {cart.length} bike{cart.length === 1 ? "" : "s"}
                  </small>
                </div>
              </div>
              <div className="summary-total">
                <span>Total</span>
                <strong>{formatPeso(total)}</strong>
              </div>
              <p className="summary-note">
                <LockKeyhole size={13} /> No payment until you confirm
              </p>
            </aside>
          </div>
        )}
      </main>
      {showReservationConfirm && (
        <div
          className="booking-date-modal-backdrop reservation-confirm-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !submitting) {
              setShowReservationConfirm(false);
            }
          }}
        >
          <section
            className="booking-date-modal reservation-confirm-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="reservation-confirm-title"
          >
            <span className="confirmation-icon">
              <CalendarDays size={25} />
            </span>
            <span className="step-overline">Final confirmation</span>
            <h2 id="reservation-confirm-title">Confirm this reservation?</h2>
            <p>Please check the details before we hold the selected bikes.</p>
            <div className="review-list reservation-confirm-details">
              <div>
                <span>Bikes</span>
                <strong>{cart.map((bike) => bike.name).join(", ")}</strong>
              </div>
              <div>
                <span>Pickup</span>
                <strong>
                  {pickupDate ? formatPickupLabel(pickupDate, pickupTime) : "Not set"}
                </strong>
              </div>
              <div>
                <span>Payment</span>
                <strong>{payment === "cash" ? "Cash at pickup" : "GCash"}</strong>
              </div>
              <div>
                <span>Total</span>
                <strong>{formatPeso(total)}</strong>
              </div>
            </div>
            <div className="reservation-confirm-actions">
              <button
                className="ghost-action"
                type="button"
                disabled={submitting}
                onClick={() => setShowReservationConfirm(false)}
              >
                Go back
              </button>
              <button
                className="primary-button"
                type="button"
                disabled={submitting}
                onClick={() => void submit()}
              >
                {submitting ? "Confirming…" : "Yes, confirm reservation"}
                {!submitting && <Check size={15} />}
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

function StaffRejectButton({
  booking,
  disabled,
  onDone,
}: {
  booking: Booking;
  disabled?: boolean;
  onDone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const reject = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      await api.rejectBooking(booking.id);
      toast.success("Reservation rejected");
      onDone();
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "Could not reject.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <button
      className="ghost-action"
      type="button"
      disabled={busy || disabled}
      onClick={reject}
      onBlur={() => {
        if (!busy) setConfirming(false);
      }}
    >
      {busy ? "Rejecting…" : confirming ? "Confirm reject" : "Reject reservation"}
    </button>
  );
}

const ImagePreviewContext = createContext<(src: string, alt: string) => void>(() => {});

function ImagePreviewProvider({ children }: { children: React.ReactNode }) {
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPreview(null);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [preview]);

  return (
    <ImagePreviewContext.Provider value={(src, alt) => setPreview({ src, alt })}>
      {children}
      {preview && (
        <div
          className="image-preview-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={preview.alt}
          onClick={() => setPreview(null)}
        >
          <button
            className="image-preview-close"
            type="button"
            aria-label="Close image"
            onClick={() => setPreview(null)}
          >
            <X size={18} />
          </button>
          <img
            className="image-preview-photo"
            src={preview.src}
            alt={preview.alt}
            onClick={(event) => event.stopPropagation()}
          />
        </div>
      )}
    </ImagePreviewContext.Provider>
  );
}

function ClickableBikePhoto({
  type,
  imageUrl,
  alt,
  className,
}: {
  type: BikeType | null;
  imageUrl?: string | null;
  alt: string;
  className?: string;
}) {
  const open = useContext(ImagePreviewContext);
  const art = <BikeArt type={type} imageUrl={imageUrl} alt={alt} />;
  if (!imageUrl) {
    return className ? <span className={className}>{art}</span> : art;
  }
  return (
    <button
      type="button"
      className={className ? `${className} image-preview-trigger` : "image-preview-trigger"}
      onClick={(event) => {
        event.stopPropagation();
        open(imageUrl, alt);
      }}
      aria-label={`View ${alt}`}
    >
      {art}
    </button>
  );
}

function ReservationBikes({ booking }: { booking: StaffBooking }) {
  if (booking.rentals.length === 0) {
    return <span className="reservation-bikes-empty">No bikes</span>;
  }
  return (
    <div className="reservation-bikes">
      {booking.rentals.map((rental) => (
        <span className="reservation-bike" key={rental.id}>
          <ClickableBikePhoto
            className="reservation-bike-photo"
            type={rental.bike_type}
            imageUrl={rental.bike_image_url}
            alt={rental.bike_name ?? "Bike"}
          />
          <strong>{rental.bike_name ?? "Bike"}</strong>
        </span>
      ))}
    </div>
  );
}

function StaffBookingActions({
  booking,
  busy,
  fullButtons,
  run,
  onRejected,
}: {
  booking: StaffBooking;
  busy: boolean;
  fullButtons?: boolean;
  run: (label: string, action: () => Promise<unknown>) => Promise<void>;
  onRejected: () => void;
}) {
  const [confirmingReservation, setConfirmingReservation] = useState(false);
  const primary = fullButtons ? "primary-button full-button" : "primary-button";
  return (
    <>
      {booking.booking_type === "new" &&
        !booking.reservation_confirmed_at &&
        booking.rentals.length > 0 &&
        booking.rentals.every((rental) => rental.status === "reserved") && (
          <button
            className={primary}
            type="button"
            disabled={busy}
            onBlur={() => {
              if (!busy) setConfirmingReservation(false);
            }}
            onClick={() => {
              if (!confirmingReservation) {
                setConfirmingReservation(true);
                return;
              }
              setConfirmingReservation(false);
              void run("Reservation confirmed", () =>
                api.confirmReservation(booking.id),
              );
            }}
          >
            {confirmingReservation ? "Yes, confirm reservation" : "Confirm reservation"}
            <Check size={15} />
          </button>
        )}
      {booking.payment_method === "cash" &&
        booking.payment_status === "unpaid_pending_pickup" && (
          <button
            className={primary}
            type="button"
            disabled={busy}
            onClick={() => void run("Cash recorded", () => api.recordCash(booking.id))}
          >
            Record cash payment <ArrowUpRight size={15} />
          </button>
        )}
      {booking.payment_method === "gcash" &&
        booking.payment_status === "pending_verification" && (
          <>
            <button
              className={primary}
              type="button"
              disabled={busy}
              onClick={() =>
                void run("GCash accepted", () => api.verifyGcash(booking.id, "accepted"))
              }
            >
              Accept GCash <ArrowUpRight size={15} />
            </button>
            <button
              className="ghost-action"
              type="button"
              disabled={busy}
              onClick={() =>
                void run("GCash rejected", () => api.verifyGcash(booking.id, "rejected"))
              }
            >
              Reject receipt
            </button>
          </>
        )}
      {booking.booking_type === "new" &&
        booking.payment_status === "paid" &&
        booking.rentals.length > 0 &&
        booking.rentals.every((rental) => rental.status === "reserved") && (
          <button
            className={primary}
            type="button"
            disabled={busy}
            onClick={() =>
              void run("Bikes released", () => api.releaseBooking(booking.id))
            }
          >
            Release bikes <ArrowUpRight size={15} />
          </button>
        )}
      {canCancelBooking(booking) && (
        <StaffRejectButton booking={booking} disabled={busy} onDone={onRejected} />
      )}
    </>
  );
}

function CancelRideButton({
  booking,
  onDone,
}: {
  booking: Booking;
  onDone: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  const cancel = async () => {
    if (!confirming) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      await api.cancelBooking(booking.id);
      toast.success("Reservation cancelled");
      onDone();
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "Could not cancel.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  };

  return (
    <button
      className="ghost-action"
      type="button"
      disabled={busy}
      onClick={cancel}
      onBlur={() => {
        if (!busy) setConfirming(false);
      }}
    >
      {busy ? "Cancelling…" : confirming ? "Confirm cancel" : "Cancel reservation"}
    </button>
  );
}

function RentalPhaseFiveActions({
  rental,
}: {
  rental: Rental;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const canAct = rental.status === "active";

  const submitSwap = async () => {
    if (reason.trim().length < 3) {
      toast.warning("Tell staff why you need a different bike");
      return;
    }
    setBusy(true);
    try {
      await api.createSwapRequest(rental.id, reason.trim());
      toast.success("Swap request sent");
      setOpen(false);
      setReason("");
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "Could not request swap.");
    } finally {
      setBusy(false);
    }
  };

  if (!canAct) return null;
  return (
    <>
      <div className="rental-inline-actions">
        <a className="secondary-button" href={`/extensions/${rental.id}`}>
          Extend rent <ArrowUpRight size={14} />
        </a>
        <button className="ghost-action" type="button" onClick={() => setOpen(true)}>
          Request a swap
        </button>
      </div>
      {open && (
        <div className="booking-date-modal-backdrop" role="presentation">
          <section className="booking-date-modal phase-five-modal" role="dialog" aria-modal="true" aria-labelledby="swap-request-title">
            <button className="booking-date-close" type="button" onClick={() => setOpen(false)} aria-label="Close">
              <X size={15} />
            </button>
            <span className="micro-label">{rental.bike_name ?? "Active rental"}</span>
            <h2 id="swap-request-title">Request a swap.</h2>
            <p>Staff will choose an available replacement bike at the counter.</p>
            <label className="field-block phase-five-reason">
              <span>Reason</span>
              <textarea maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} />
            </label>
            <button className="primary-button full-button" type="button" disabled={busy} onClick={submitSwap}>
              {busy ? "Sending…" : "Send swap request"}
            </button>
          </section>
        </div>
      )}
    </>
  );
}

function MyRides({
  bookings,
  onBookAnother,
}: {
  bookings: ReturnType<typeof useMyBookings>;
  onBookAnother: () => void;
}) {
  const { data, loading, error, reload } = bookings;

  const [active, history] = useMemo(() => {
    const isLive = (booking: Booking) =>
      booking.rentals.some((rental) =>
        ["reserved", "active", "overdue"].includes(rental.status),
      );
    return [
      (data ?? []).filter(isLive),
      (data ?? []).filter((booking) => !isLive(booking)),
    ];
  }, [data]);

  return (
    <div className="product-main-inner">
      <div className="page-heading">
        <div>
          <span className="micro-label">Customer dashboard</span>
          <h1>My rides.</h1>
          <p>Your reservations, payment status, and everything you need at pickup.</p>
        </div>
        <button className="primary-button" onClick={onBookAnother}>
          Book another ride <ArrowUpRight size={15} />
        </button>
      </div>

      {error && <AsyncNote tone="error" message={error} onRetry={reload} />}
      {loading && !data && <AsyncNote message="Loading your reservations…" />}
      {!loading && !error && data?.length === 0 && (
        <AsyncNote message="No reservations yet. Your bookings will appear here." />
      )}

      {active.map((booking) => (
        <section className="rides-list-card" key={booking.id} style={{ marginBottom: 18 }}>
          <div className="card-title-row">
            <div>
              <span className="micro-label">
                Reservation {booking.booking_ref ?? booking.id.slice(0, 8)}
              </span>
              <h2>
                {formatPickupLabel(
                  booking.expected_pickup_date,
                  booking.expected_pickup_time,
                )}{" "}
                · {booking.rate_selected === "weekly" ? "Weekly" : "Daily"}
              </h2>
            </div>
            <Pill tone={booking.payment_status === "paid" ? "paid" : "clay"}>
              {PAYMENT_STATUS_LABELS[booking.payment_status]}
            </Pill>
          </div>

          {booking.booking_type === "new" && (
            <div
              className={
                booking.reservation_confirmed_at
                  ? "ride-status-banner owner-confirmed"
                  : "ride-status-banner"
              }
            >
              <div className="ride-status-mark">
                {booking.reservation_confirmed_at ? (
                  <CheckCircle2 size={19} />
                ) : (
                  <Clock3 size={19} />
                )}
              </div>
              <div>
                <span className="micro-label">Owner confirmation</span>
                <h3>
                  {booking.reservation_confirmed_at
                    ? "Reservation confirmed by the owner"
                    : "Waiting for owner confirmation"}
                </h3>
                <p>
                  {booking.reservation_confirmed_at
                    ? `Confirmed ${formatDateTimeLabel(booking.reservation_confirmed_at) ?? ""}`
                    : "The shop will review your requested bikes and pickup schedule."}
                </p>
              </div>
            </div>
          )}

          {toAmount(booking.balance_due) > 0 && (
            <div className="ride-status-banner">
              <div className="ride-status-mark">
                <Clock3 size={19} />
              </div>
              <div>
                <span className="micro-label">Balance due</span>
                <h3>
                  {booking.payment_method === "cash"
                    ? "Pay the exact total at the counter"
                    : "Awaiting GCash verification"}
                </h3>
                <p>
                  <strong>{formatPeso(booking.balance_due)}</strong> before your bikes are
                  released.
                </p>
              </div>
            </div>
          )}

          {booking.rentals.map((rental) => (
            <div className="ride-bike-row" key={rental.id}>
              <ClickableBikePhoto
                type={rental.bike_type}
                imageUrl={rental.bike_image_url}
                alt={rental.bike_name ?? "Bike"}
              />
              <div className="ride-bike-copy">
                <span className="bike-kind">
                  {rental.bike_type ? BIKE_TYPE_LABELS[rental.bike_type] : "Bike"}
                </span>
                <h3>{rental.bike_name ?? "Bike"}</h3>
                <p>
                  {formatDateTimeLabel(rental.due_at)
                    ? `Due ${formatDateTimeLabel(rental.due_at)}`
                    : "Return time set at pickup"}
                </p>
              </div>
              <Pill tone={rental.status === "overdue" ? "clay" : "sage"}>
                {RENTAL_STATUS_LABELS[rental.status]}
              </Pill>
              <b>{formatPeso(rental.price)}</b>
              <RentalPhaseFiveActions rental={rental} onDone={reload} />
            </div>
          ))}

          <div className="ride-actions">
            {canCancelBooking(booking) && (
              <CancelRideButton booking={booking} onDone={reload} />
            )}
          </div>
        </section>
      ))}

      {history.length > 0 && (
        <section className="rides-list-card history-card">
          <div className="card-title-row">
            <div>
              <span className="micro-label">Past activity</span>
              <h2>Ride history</h2>
            </div>
          </div>
          {history.map((booking) => (
            <div className="history-row" key={booking.id}>
              <span className="history-date">
                {formatPickupLabel(
                  booking.expected_pickup_date,
                  booking.expected_pickup_time,
                )}
              </span>
              <div>
                <strong>
                  {booking.booking_type === "extension"
                    ? "Rental extension"
                    : booking.rentals.map((rental) => rental.bike_name ?? "Bike").join(", ")}
                </strong>
                <span>
                  {booking.rate_selected === "weekly" ? "Weekly" : "Daily"} ·{" "}
                  {booking.payment_method === "cash" ? "Cash" : "GCash"} ·{" "}
                  {formatPeso(booking.total_price)}
                </span>
              </div>
              <Pill tone="paid">{PAYMENT_STATUS_LABELS[booking.payment_status]}</Pill>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// =============================================================================
// Staff and admin
// =============================================================================

function matchesBikeQuery(bike: Bike, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return (
    bike.name.toLowerCase().includes(needle) ||
    bike.type.toLowerCase().includes(needle) ||
    BIKE_TYPE_LABELS[bike.type].toLowerCase().includes(needle)
  );
}

function SwapBikePicker({
  bikes,
  selectedId,
  excludeId,
  onSelect,
}: {
  bikes: Bike[];
  selectedId: string;
  excludeId: string | null;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const options = bikes.filter(
    (bike) =>
      bike.status === "available" &&
      bike.id !== excludeId &&
      matchesBikeQuery(bike, query),
  );

  return (
    <div className="swap-bike-picker">
      <span className="field-block">
        <span>Replacement bike</span>
      </span>
      <label className="swap-bike-search">
        <Search size={15} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search name or type"
          aria-label="Search available bikes"
        />
      </label>
      {options.length === 0 ? (
        <AsyncNote
          message={
            query.trim()
              ? "No available bikes match that search."
              : "No available bikes."
          }
        />
      ) : (
        <div className="swap-bike-grid" role="listbox" aria-label="Available replacement bikes">
          {options.map((bike) => {
            const chosen = bike.id === selectedId;
            return (
              <button
                key={bike.id}
                type="button"
                role="option"
                aria-selected={chosen}
                className={chosen ? "swap-bike-option selected" : "swap-bike-option"}
                onClick={() => onSelect(chosen ? "" : bike.id)}
              >
                <span className="swap-bike-photo">
                  <BikeArt type={bike.type} imageUrl={bike.image_url} alt={bike.name} />
                </span>
                <span className="bike-kind">{BIKE_TYPE_LABELS[bike.type]}</span>
                <strong>{bike.name}</strong>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function auditActionLabel(action: string): string {
  return action
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function StaffView() {
  const { profile } = useAuth();
  const [opsScreen, setOpsScreen] = useState<OpsScreen>("queue");
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [tab, setTab] = useState<"all" | "today" | "outstanding" | "pending">("today");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const queue = useStaffBookings(search);
  const swaps = useSwapRequests();
  const replacementBikes = useBikes(null, "daily");
  const [replacementByRequest, setReplacementByRequest] = useState<Record<string, string>>({});
  const today = todayIso();

  const visible = useMemo(() => {
    const rows = (queue.data ?? []).filter((row) => row.booking_type !== "extension");
    let next = rows;
    if (tab === "today") next = rows.filter((row) => row.expected_pickup_date === today);
    else if (tab === "outstanding") {
      next = rows.filter((row) =>
        row.rentals.some((rental) => rental.status === "active" || rental.status === "overdue"),
      );
    } else if (tab === "pending") {
      next = rows.filter(
        (row) =>
          row.payment_method === "gcash" && row.payment_status === "pending_verification",
      );
    }
    return [...next].sort(byHandoffQueue);
  }, [queue.data, tab, today]);

  const selected = visible.find((row) => row.id === selectedId) ?? visible[0] ?? null;

  const pickupsToday = (queue.data ?? []).filter(
    (row) =>
      row.expected_pickup_date === today &&
      row.rentals.some((rental) => rental.status === "reserved"),
  ).length;
  const returnsDue = (queue.data ?? []).filter((row) =>
    row.rentals.some((rental) => rental.status === "active" || rental.status === "overdue"),
  ).length;
  const needsAttention = (queue.data ?? []).filter(
    (row) =>
      row.payment_status === "pending_verification" ||
      row.rentals.some((rental) => rental.status === "overdue"),
  ).length;

  const initials = (profile?.name ?? profile?.email ?? "Staff")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join("");
  // Badges mirror what each screen asks staff to act on.
  const pendingSwapCount = (swaps.data ?? []).filter((request) => request.status === "pending").length;
  const pendingExtensionCount = (queue.data ?? []).filter(
    (row) =>
      row.booking_type === "extension" &&
      !row.extension_applied_at &&
      ["unpaid_pending_pickup", "pending_verification", "paid"].includes(row.payment_status),
  ).length;
  const opsNav = {
    onScreen: setOpsScreen,
    badges: { queue: needsAttention, swaps: pendingSwapCount, extensions: pendingExtensionCount },
    initials,
    name: profile?.name || "Counter",
    roleLabel: profile?.role === "admin" ? "Admin" : "Staff",
  };

  const run = async (label: string, action: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await action();
      toast.success(label);
      queue.reload();
    } catch (cause) {
      toast.error(cause instanceof ApiError ? cause.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  };

  if (opsScreen === "extensions") {
    const extensions = (queue.data ?? [])
      .filter((row) => row.booking_type === "extension")
      .slice()
      .sort(byPickupDate);
    const rentalById = new Map(
      (queue.data ?? [])
        .flatMap((booking) => booking.rentals)
        .map((rental) => [rental.id, rental] as const),
    );

    return (
      <div className="product-layout ops-layout">
        <StaffOpsNav screen="extensions" {...opsNav} />
        <main id="main" className="product-main">
          <div className="page-heading ops-heading">
            <div>
              <span className="micro-label">Staff decisions</span>
              <h1>Extension requests.</h1>
              <p>Take exact payment, verify GCash, then approve the new due time.</p>
            </div>
          </div>
          {queue.error && <AsyncNote tone="error" message={queue.error} onRetry={queue.reload} />}
          {queue.loading && !queue.data && <AsyncNote message="Loading extension requests…" />}
          {!queue.loading && extensions.length === 0 && <AsyncNote message="No extension requests yet." />}
          <div className="staff-extension-grid">
            {extensions.map((row) => {
              const rental = row.rental_id ? rentalById.get(row.rental_id) : undefined;
              const rowBusy = busy && selectedId === row.id;
              const perform = async (label: string, action: () => Promise<unknown>) => {
                setSelectedId(row.id);
                await run(label, action);
              };
              return (
                <section className="staff-extension-card" key={row.id}>
                  <div className="card-title-row">
                    <div>
                      <span className="micro-label">{row.booking_ref ?? row.id.slice(0, 8)}</span>
                      <h2>{row.customer_name}</h2>
                      <p className="handoff-email">{row.customer_email}</p>
                    </div>
                    <Pill tone={row.extension_applied_at ? "paid" : "neutral"}>
                      {row.extension_applied_at
                        ? "Approved"
                        : row.payment_status === "paid"
                          ? "Ready for approval"
                          : PAYMENT_STATUS_LABELS[row.payment_status]}
                    </Pill>
                  </div>
                  <div className="staff-extension-bike">
                    <ClickableBikePhoto
                      type={rental?.bike_type ?? null}
                      imageUrl={rental?.bike_image_url}
                      alt={rental?.bike_name ?? "Rental bike"}
                    />
                    <div>
                      <span className="bike-kind">
                        {rental?.bike_type ? BIKE_TYPE_LABELS[rental.bike_type] : "Rental"}
                      </span>
                      <h3>{rental?.bike_name ?? "Bike"}</h3>
                      <p>Current due: {formatDateTimeLabel(rental?.due_at ?? null) ?? "—"}</p>
                    </div>
                  </div>
                  <dl className="staff-extension-details">
                    <div><dt>Period</dt><dd>{row.rate_selected === "weekly" ? "One week" : "One day"}</dd></div>
                    <div><dt>Exact total</dt><dd>{formatPeso(row.total_price)}</dd></div>
                    <div><dt>Payment</dt><dd>{row.payment_method === "gcash" ? "GCash" : "Cash"}</dd></div>
                  </dl>
                  {row.gcash_ref_no && <p className="handoff-meta">GCash ref: {row.gcash_ref_no}</p>}
                  {row.gcash_receipt_url && (
                    <a href={row.gcash_receipt_url} target="_blank" rel="noreferrer">
                      <img className="staff-extension-receipt" src={row.gcash_receipt_url} alt="GCash receipt" />
                    </a>
                  )}
                  <div className="staff-extension-actions">
                    {row.payment_method === "cash" &&
                      row.payment_status === "unpaid_pending_pickup" && (
                        <button className="primary-button" type="button" disabled={rowBusy} onClick={() => void perform("Cash recorded", () => api.recordCash(row.id))}>
                          Record exact cash
                        </button>
                      )}
                    {row.payment_method === "gcash" &&
                      row.payment_status === "pending_verification" && (
                        <>
                          <button className="primary-button" type="button" disabled={rowBusy} onClick={() => void perform("GCash accepted", () => api.verifyGcash(row.id, "accepted"))}>
                            Accept GCash
                          </button>
                          <button className="ghost-action" type="button" disabled={rowBusy} onClick={() => void perform("GCash rejected", () => api.verifyGcash(row.id, "rejected"))}>
                            Reject
                          </button>
                        </>
                      )}
                    {row.payment_status === "paid" && !row.extension_applied_at && (
                      <button className="primary-button" type="button" disabled={rowBusy} onClick={() => void perform("Extension approved", () => api.approveExtension(row.id))}>
                        Approve extension <ArrowUpRight size={15} />
                      </button>
                    )}
                    {row.extension_applied_at && (
                      <span className="extension-approved-note">
                        <CheckCircle2 size={16} /> Due time updated
                      </span>
                    )}
                  </div>
                </section>
              );
            })}
          </div>
        </main>
      </div>
    );
  }

  if (opsScreen === "swaps") {
    const pendingSwaps = (swaps.data ?? []).filter((request) => request.status === "pending");
    const availableReplacements = (replacementBikes.data ?? []).filter(
      (bike) => bike.status === "available",
    );
    const decide = async (requestId: string, decision: "approved" | "rejected") => {
      const newBikeId = replacementByRequest[requestId];
      if (decision === "approved" && !newBikeId) {
        toast.warning("Choose a replacement bike");
        return;
      }
      setBusy(true);
      try {
        await api.decideSwapRequest(requestId, {
          decision,
          new_bike_id: decision === "approved" ? newBikeId : null,
          original_bike_status: "available",
        });
        toast.success(decision === "approved" ? "Swap approved" : "Swap rejected");
        swaps.reload();
        replacementBikes.reload();
        queue.reload();
      } catch (cause) {
        toast.error(cause instanceof ApiError ? cause.message : "Could not decide swap.");
      } finally {
        setBusy(false);
      }
    };

    return (
      <div className="product-layout ops-layout">
        <StaffOpsNav screen="swaps" {...opsNav} />
        <main id="main" className="product-main">
          <div className="page-heading ops-heading">
            <div><span className="micro-label">Staff decisions</span><h1>Swap requests.</h1><p>Assign an available bike or reject the request.</p></div>
          </div>
          {swaps.error && <AsyncNote tone="error" message={swaps.error} onRetry={swaps.reload} />}
          {swaps.loading && !swaps.data && <AsyncNote message="Loading swap requests…" />}
          {replacementBikes.error && (
            <AsyncNote tone="error" message={replacementBikes.error} onRetry={replacementBikes.reload} />
          )}
          {!swaps.loading && pendingSwaps.length === 0 && <AsyncNote message="No pending swap requests." />}
          <div className="swap-request-grid">
            {pendingSwaps.map((request) => {
              const currentBike = (replacementBikes.data ?? []).find(
                (bike) => bike.id === request.original_bike_id,
              );
              return (
              <section className="rides-list-card" key={request.id}>
                <div className="swap-current-bike">
                  <ClickableBikePhoto
                    className="swap-bike-photo"
                    type={currentBike?.type ?? "japanese"}
                    imageUrl={currentBike?.image_url}
                    alt={request.original_bike_name ?? "Current bike"}
                  />
                  <div>
                    <span className="micro-label">{request.customer_name ?? "Customer"}</span>
                    <h2>{request.original_bike_name ?? "Current bike"}</h2>
                    <span className="bike-kind">
                      {currentBike ? BIKE_TYPE_LABELS[currentBike.type] : "On rent"}
                    </span>
                  </div>
                </div>
                <p>{request.reason}</p>
                <SwapBikePicker
                  bikes={availableReplacements}
                  selectedId={replacementByRequest[request.id] ?? ""}
                  excludeId={request.original_bike_id}
                  onSelect={(id) =>
                    setReplacementByRequest((current) => ({ ...current, [request.id]: id }))
                  }
                />
                <div className="ride-actions">
                  <button className="primary-button" type="button" disabled={busy} onClick={() => void decide(request.id, "approved")}>Approve</button>
                  <button className="ghost-action" type="button" disabled={busy} onClick={() => void decide(request.id, "rejected")}>Reject</button>
                </div>
              </section>
              );
            })}
          </div>
        </main>
      </div>
    );
  }

  if (opsScreen === "reservations") {
    const reservations = (queue.data ?? [])
      .filter(
        (row) =>
          row.booking_type === "new" &&
          row.payment_method === "cash" &&
          row.payment_status === "unpaid_pending_pickup" &&
          row.rentals.length > 0 &&
          row.rentals.every((rental) => rental.status === "reserved"),
      )
      .slice()
      .sort(byPickupDate);

    return (
      <div className="product-layout ops-layout">
        <StaffOpsNav screen="reservations" {...opsNav} />
        <main id="main" className="product-main">
          <div className="page-heading ops-heading">
            <div>
              <span className="micro-label">Staff decisions</span>
              <h1>Reservations.</h1>
              <p>Cash at the counter, upcoming first. Record exact payment or reject.</p>
            </div>
          </div>
          <div className="ops-toolbar">
            <input
              className="ops-search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search name, email, or VC-…"
              aria-label="Search reservations"
            />
          </div>
          {queue.error && <AsyncNote tone="error" message={queue.error} onRetry={queue.reload} />}
          {queue.loading && !queue.data && <AsyncNote message="Loading reservations…" />}
          {!queue.loading && reservations.length === 0 && (
            <AsyncNote message="No cash-at-counter reservations." />
          )}
          <div className="staff-extension-grid">
            {reservations.map((row) => {
              const status = deskStatus(row);
              const rowBusy = busy && selectedId === row.id;
              const perform = async (label: string, action: () => Promise<unknown>) => {
                setSelectedId(row.id);
                await run(label, action);
              };
              return (
                <section className="staff-extension-card" key={row.id}>
                  <div className="card-title-row">
                    <div>
                      <span className="micro-label">
                        {formatPickupLabel(
                          row.expected_pickup_date,
                          row.expected_pickup_time,
                        )}{" "}
                        · {row.booking_ref ?? row.id.slice(0, 8)}
                      </span>
                      <h2>{row.customer_name}</h2>
                      <p className="handoff-email">{row.customer_email}</p>
                    </div>
                    <Pill tone={status.tone}>{status.label}</Pill>
                  </div>
                  <div className="staff-reservation-bikes">
                    {row.rentals.map((rental) => (
                      <div className="staff-extension-bike" key={rental.id}>
                        <ClickableBikePhoto
                          type={rental.bike_type}
                          imageUrl={rental.bike_image_url}
                          alt={rental.bike_name ?? "Bike"}
                        />
                        <div>
                          <span className="bike-kind">
                            {rental.bike_type ? BIKE_TYPE_LABELS[rental.bike_type] : "Bike"}
                          </span>
                          <h3>{rental.bike_name ?? "Bike"}</h3>
                          <p>{RENTAL_STATUS_LABELS[rental.status]}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                  <dl className="staff-extension-details">
                    <div>
                      <dt>Pickup</dt>
                      <dd>
                        {formatPickupLabel(
                          row.expected_pickup_date,
                          row.expected_pickup_time,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Rate</dt>
                      <dd>{row.rate_selected === "weekly" ? "Weekly" : "Daily"}</dd>
                    </div>
                    <div>
                      <dt>Exact total</dt>
                      <dd>{formatPeso(row.total_price)}</dd>
                    </div>
                  </dl>
                  {row.gcash_ref_no && <p className="handoff-meta">GCash ref: {row.gcash_ref_no}</p>}
                  {row.gcash_receipt_url && (
                    <a href={row.gcash_receipt_url} target="_blank" rel="noreferrer">
                      <img
                        className="staff-extension-receipt"
                        src={row.gcash_receipt_url}
                        alt="GCash receipt"
                      />
                    </a>
                  )}
                  <div className="staff-extension-actions">
                    <StaffBookingActions
                      booking={row}
                      busy={rowBusy}
                      run={perform}
                      onRejected={queue.reload}
                    />
                  </div>
                </section>
              );
            })}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="product-layout ops-layout">
      <StaffOpsNav screen="queue" {...opsNav} />
      <main id="main" className="product-main">
        <div className="page-heading ops-heading">
          <div>
            <span className="micro-label">{formatDateLabel(today)}</span>
            <h1>Counter overview.</h1>
            <p>Pickups, GCash review, cash, release, and returns.</p>
          </div>
        </div>

        {queue.error && (
          <AsyncNote tone="error" message={queue.error} onRetry={queue.reload} />
        )}

        <div className="ops-metrics">
          <div>
            <span className="metric-icon sage-icon">
              <PackageCheck size={18} />
            </span>
            <span className="micro-label">Expected pickups</span>
            <strong>{queue.loading && !queue.data ? "…" : pickupsToday}</strong>
            <small>Reserved for today</small>
          </div>
          <div>
            <span className="metric-icon clay-icon">
              <BikeIcon size={18} />
            </span>
            <span className="micro-label">Out on rent</span>
            <strong>{queue.loading && !queue.data ? "…" : returnsDue}</strong>
            <small>Active or overdue</small>
          </div>
          <div>
            <span className="metric-icon navy-icon">
              <AlertTriangle size={18} />
            </span>
            <span className="micro-label">Needs attention</span>
            <strong>{queue.loading && !queue.data ? "…" : needsAttention}</strong>
            <small>GCash pending or overdue</small>
          </div>
        </div>

        <div className="ops-toolbar">
          <input
            className="ops-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search name, email, or VC-…"
            aria-label="Search bookings"
          />
          <div className="ops-tabs" role="tablist" aria-label="Queue filters">
            {(
              [
                ["today", "Today"],
                ["outstanding", "Out"],
                ["pending", "GCash"],
                ["all", "All"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                className={tab === id ? "ops-tab active" : "ops-tab"}
                onClick={() => setTab(id)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="ops-columns">
          <section className="queue-card">
            <div className="card-title-row">
              <div>
                <span className="micro-label">Handoff queue</span>
                <h2>
                  {tab === "today"
                    ? "Today"
                    : tab === "outstanding"
                      ? "Outstanding"
                      : tab === "pending"
                        ? "GCash pending"
                        : "All bookings"}
                </h2>
              </div>
            </div>
            {queue.loading && !queue.data && <AsyncNote message="Loading the desk…" />}
            {!queue.loading && visible.length === 0 && (
              <AsyncNote message="Nothing in this queue." />
            )}
            <div className="reservation-list">
              {visible.map((booking) => {
                const status = deskStatus(booking);
                return (
                  <div
                    role="button"
                    tabIndex={0}
                    className={
                      selected?.id === booking.id
                        ? "reservation-row focused"
                        : "reservation-row"
                    }
                    key={booking.id}
                    onClick={() => setSelectedId(booking.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        setSelectedId(booking.id);
                      }
                    }}
                  >
                    <div className="reservation-time">
                      <strong>
                        {formatTimeLabel(booking.expected_pickup_time) ??
                          formatDateLabel(booking.expected_pickup_date)}
                      </strong>
                      <span>
                        {[
                          formatTimeLabel(booking.expected_pickup_time)
                            ? formatDateLabel(booking.expected_pickup_date)
                            : null,
                          booking.booking_ref ?? booking.id.slice(0, 8),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    </div>
                    <div className="reservation-person">
                      <span className="avatar tiny-avatar">
                        {booking.customer_name
                          .split(" ")
                          .map((part) => part[0])
                          .join("")
                          .slice(0, 2)
                          .toUpperCase()}
                      </span>
                      <div>
                        <strong>{booking.customer_name}</strong>
                        <ReservationBikes booking={booking} />
                        <span>
                          {booking.payment_method === "cash" ? "Cash" : "GCash"}
                        </span>
                      </div>
                    </div>
                    <Pill tone={status.tone}>{status.label}</Pill>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="handoff-card">
            {selected ? (
              <>
                <div className="card-title-row">
                  <div>
                    <span className="micro-label">
                      Selected · {selected.booking_ref ?? selected.id.slice(0, 8)}
                    </span>
                    <h2>{selected.customer_name}</h2>
                    <p className="handoff-email">{selected.customer_email}</p>
                  </div>
                  <Pill tone={deskStatus(selected).tone}>{deskStatus(selected).label}</Pill>
                </div>

                <p className="handoff-meta">
                  {formatPeso(selected.total_price)} ·{" "}
                  {selected.rate_selected === "weekly" ? "Weekly" : "Daily"} · pickup{" "}
                  {formatPickupLabel(
                    selected.expected_pickup_date,
                    selected.expected_pickup_time,
                  )}
                </p>

                {selected.payment_method === "gcash" && selected.gcash_ref_no && (
                  <p className="handoff-meta">Ref {selected.gcash_ref_no}</p>
                )}
                {selected.gcash_receipt_url && (
                  <a
                    className="handoff-receipt-link"
                    href={selected.gcash_receipt_url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <img
                      className="handoff-receipt"
                      src={selected.gcash_receipt_url}
                      alt="GCash receipt"
                    />
                  </a>
                )}

                {selected.rentals.map((rental) => (
                  <div className="ride-bike-row" key={rental.id}>
                    <ClickableBikePhoto
                      className="handoff-bike-photo"
                      type={rental.bike_type}
                      imageUrl={rental.bike_image_url}
                      alt={rental.bike_name ?? "Bike"}
                    />
                    <div className="ride-bike-copy">
                      <span className="bike-kind">
                        {rental.bike_type ? BIKE_TYPE_LABELS[rental.bike_type] : "Bike"}
                      </span>
                      <h3>{rental.bike_name ?? "Bike"}</h3>
                      <p>{RENTAL_STATUS_LABELS[rental.status]}</p>
                    </div>
                    {(rental.status === "active" || rental.status === "overdue") && (
                      <button
                        className="secondary-button"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          run("Bike returned", () => api.returnRental(rental.id))
                        }
                      >
                        Return
                      </button>
                    )}
                  </div>
                ))}

                <div className="handoff-stack">
                  <StaffBookingActions
                    booking={selected}
                    busy={busy}
                    fullButtons
                    run={run}
                    onRejected={queue.reload}
                  />
                  {selected.booking_type === "extension" &&
                    selected.payment_status === "paid" &&
                    !selected.extension_applied_at && (
                      <button
                        className="primary-button full-button"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          run("Extension approved", () => api.approveExtension(selected.id))
                        }
                      >
                        Approve extension <ArrowUpRight size={15} />
                      </button>
                    )}
                </div>
              </>
            ) : (
              <AsyncNote message="Select a reservation from the queue." />
            )}
          </section>
        </div>
      </main>
    </div>
  );
}

function localDateTimeToIso(value: string): string {
  return new Date(value).toISOString();
}

function isoToLocalDateTime(value: string | null): string {
  if (!value) return "";
  const date = new Date(value);
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function localDateStartIso(value: string): string {
  return new Date(`${value}T00:00:00`).toISOString();
}

function localDateExclusiveEndIso(value: string): string {
  const next = new Date(`${value}T00:00:00`);
  next.setDate(next.getDate() + 1);
  return next.toISOString();
}

function ShopClosuresCard() {
  const list = useAdminClosures();
  const { data: closures, loading, error, reload } = list;
  const [kind, setKind] = useState<ClosureKind>("hours");
  const [startLocal, setStartLocal] = useState("");
  const [endLocal, setEndLocal] = useState("");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [bufferBefore, setBufferBefore] = useState<ClosureBufferMinutes>(0);
  const [bufferAfter, setBufferAfter] = useState<ClosureBufferMinutes>(30);
  const [message, setMessage] = useState("");
  const [preview, setPreview] = useState<ClosurePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const buildBody = (): ShopClosureCreate | null => {
    const note = message.trim() || null;
    if (kind === "hours") {
      if (!startLocal || !endLocal) {
        toast.warning("Set start and end times");
        return null;
      }
      return {
        starts_at: localDateTimeToIso(startLocal),
        ends_at: localDateTimeToIso(endLocal),
        kind,
        buffer_before_min: bufferBefore,
        buffer_after_min: bufferAfter,
        message: note,
      };
    }
    if (!startDate || !endDate) {
      toast.warning("Set the first and last closed dates");
      return null;
    }
    if (endDate < startDate) {
      toast.warning("Last day must be on or after the first day");
      return null;
    }
    return {
      starts_at: localDateStartIso(startDate),
      ends_at: localDateExclusiveEndIso(endDate),
      kind,
      buffer_before_min: bufferBefore,
      buffer_after_min: bufferAfter,
      message: note,
    };
  };

  const runPreview = async () => {
    const body = buildBody();
    if (!body) return;
    setBusy(true);
    try {
      const next = await api.previewShopClosure(body);
      setPreview(next);
      if (next.conflicts.length === 0) {
        toast.success("No overlapping reservations");
      } else {
        toast.warning(`${next.conflicts.length} booking(s) overlap this window`);
      }
    } catch (cause) {
      toast.error(
        cause instanceof ApiError ? cause.message : "Could not preview the closure.",
      );
    } finally {
      setBusy(false);
    }
  };

  const saveClosure = async () => {
    const body = buildBody();
    if (!body) return;
    setBusy(true);
    try {
      const checked = preview ?? (await api.previewShopClosure(body));
      setPreview(checked);
      await api.createShopClosure(body);
      toast.success(
        checked.conflicts.length
          ? "Closure saved. Email the customers on the list."
          : "Closure saved",
      );
      setPreview(null);
      setMessage("");
      reload();
      window.dispatchEvent(new Event("shop-closures"));
    } catch (cause) {
      toast.error(
        cause instanceof ApiError ? cause.message : "Could not save the closure.",
      );
    } finally {
      setBusy(false);
    }
  };

  const removeClosure = async (id: string) => {
    setRemovingId(id);
    try {
      await api.deleteAdminClosure(id);
      toast.success("Closure removed");
      reload();
      window.dispatchEvent(new Event("shop-closures"));
    } catch (cause) {
      toast.error(
        cause instanceof ApiError ? cause.message : "Could not remove the closure.",
      );
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <section className="admin-card shop-closures-card">
      <div className="card-title-row">
        <div>
          <span className="micro-label">Scheduled closures · live</span>
          <h2>Blockouts</h2>
          <p>
            Hours-only still lets customers book that date. Full-day rejects new
            bookings. Preview first if that window already has reservations.
          </p>
        </div>
        <Pill tone="sage">{closures?.length ?? 0}</Pill>
      </div>

      <form
        className="admin-bike-form shop-closure-form"
        onSubmit={(event) => {
          event.preventDefault();
          void runPreview();
        }}
      >
        <label className="admin-field">
          <span>Kind</span>
          <select
            className="admin-input"
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as ClosureKind);
              setPreview(null);
            }}
          >
            <option value="hours">Hours only</option>
            <option value="full_day">Full day</option>
          </select>
        </label>
        {kind === "hours" ? (
          <>
            <label className="admin-field">
              <span>Starts</span>
              <input
                className="admin-input"
                type="datetime-local"
                value={startLocal}
                onChange={(event) => {
                  setStartLocal(event.target.value);
                  setPreview(null);
                }}
                required
              />
            </label>
            <label className="admin-field">
              <span>Ends</span>
              <input
                className="admin-input"
                type="datetime-local"
                value={endLocal}
                onChange={(event) => {
                  setEndLocal(event.target.value);
                  setPreview(null);
                }}
                required
              />
            </label>
          </>
        ) : (
          <>
            <label className="admin-field">
              <span>First day</span>
              <input
                className="admin-input"
                type="date"
                value={startDate}
                onChange={(event) => {
                  setStartDate(event.target.value);
                  setPreview(null);
                }}
                required
              />
            </label>
            <label className="admin-field">
              <span>Last day</span>
              <input
                className="admin-input"
                type="date"
                value={endDate}
                onChange={(event) => {
                  setEndDate(event.target.value);
                  setPreview(null);
                }}
                required
              />
            </label>
          </>
        )}
        <label className="admin-field">
          <span>Buffer before</span>
          <select
            className="admin-input"
            value={bufferBefore}
            onChange={(event) => {
              setBufferBefore(Number(event.target.value) as ClosureBufferMinutes);
              setPreview(null);
            }}
          >
            <option value={0}>0 min</option>
            <option value={30}>30 min</option>
            <option value={60}>60 min</option>
          </select>
        </label>
        <label className="admin-field">
          <span>Buffer after</span>
          <select
            className="admin-input"
            value={bufferAfter}
            onChange={(event) => {
              setBufferAfter(Number(event.target.value) as ClosureBufferMinutes);
              setPreview(null);
            }}
          >
            <option value={0}>0 min</option>
            <option value={30}>30 min</option>
            <option value={60}>60 min</option>
          </select>
        </label>
        <label className="admin-field admin-field-wide">
          <span>Message</span>
          <input
            className="admin-input"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
            placeholder='e.g. Closed October 25–27 for Annual Fleet Maintenance'
          />
        </label>
        <div className="shop-closure-actions">
          <button className="ghost-action" type="submit" disabled={busy}>
            {busy ? "Checking…" : "Review conflicts"}
          </button>
          <button
            className="primary-button"
            type="button"
            disabled={busy}
            onClick={() => void saveClosure()}
          >
            Save closure
          </button>
        </div>
      </form>

      {preview && (
        <div className="closure-preview">
          <p>
            Effective {formatDateTimeLabel(preview.effective_starts_at)} →{" "}
            {formatDateTimeLabel(preview.effective_ends_at)}
          </p>
          {preview.conflicts.length === 0 ? (
            <p>No overlapping reservations. Safe to save.</p>
          ) : (
            <ul>
              {preview.conflicts.map((row) => (
                <li key={row.booking_id}>
                  {row.booking_ref ?? row.booking_id} · {row.customer_name} ·{" "}
                  {row.customer_email} · pickup {formatDateLabel(row.expected_pickup_date)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {error && <AsyncNote tone="error" message={error} onRetry={reload} />}
      {loading && !closures && <AsyncNote message="Loading closures…" />}
      {closures && closures.length === 0 && !loading && (
        <AsyncNote message="No scheduled closures yet." />
      )}
      <div className="user-list">
        {closures?.map((row) => (
          <div className="user-row closure-row" key={row.id}>
            <span className="avatar">{row.kind === "hours" ? "H" : "D"}</span>
            <div>
              <strong>{row.message || (row.kind === "hours" ? "Hours close" : "Full-day close")}</strong>
              <span>
                {formatDateTimeLabel(row.effective_starts_at)} →{" "}
                {formatDateTimeLabel(row.effective_ends_at)}
                {row.buffer_before_min || row.buffer_after_min
                  ? ` · buffers ${row.buffer_before_min}/${row.buffer_after_min} min`
                  : ""}
              </span>
            </div>
            <Pill tone={row.kind === "full_day" ? "clay" : "sage"}>
              {row.kind === "full_day" ? "Full day" : "Hours"}
            </Pill>
            <button
              className="text-button"
              type="button"
              disabled={removingId === row.id}
              onClick={() => void removeClosure(row.id)}
            >
              {removingId === row.id ? "Removing…" : "Remove"}
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

function AdminView() {
  const { profile } = useAuth();
  const [auditPage, setAuditPage] = useState(1);
  const fleet = useAdminBikes();
  const accounts = useAdminUsers();
  const revenueReport = useAdminRevenue();
  const auditHistory = useAdminAuditLogs(auditPage);
  const reservationActivity = useStaffBookings("");
  const { data: bikes, loading, error, reload } = fleet;
  const {
    data: users,
    loading: usersLoading,
    error: usersError,
    reload: reloadUsers,
  } = accounts;
  const {
    data: revenue,
    loading: revenueLoading,
    error: revenueError,
    reload: reloadRevenue,
  } = revenueReport;
  const {
    data: auditLogs,
    loading: auditLoading,
    error: auditError,
    reload: reloadAudit,
  } = auditHistory;
  const {
    data: reservations,
    loading: reservationsLoading,
    error: reservationsError,
    reload: reloadReservations,
  } = reservationActivity;
  const [screen, setScreen] = useState<"overview" | "tracker" | "bikes" | "users" | "audit">(
    "bikes",
  );
  const [name, setName] = useState("");
  const [type, setType] = useState<BikeType>("japanese");
  const [dailyRate, setDailyRate] = useState("");
  const [weeklyRate, setWeeklyRate] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [photoName, setPhotoName] = useState("");
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [status, setStatus] = useState<Exclude<BikeStatus, "rented">>("available");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Bike | null>(null);
  const [query, setQuery] = useState("");
  const [shop, setShop] = useState<ShopSettings | null>(null);
  const [closeReason, setCloseReason] = useState("");
  const [shopBusy, setShopBusy] = useState(false);
  const [userQuery, setUserQuery] = useState("");
  const [userBusyId, setUserBusyId] = useState<string | null>(null);
  const [editingTrackerId, setEditingTrackerId] = useState<string | null>(null);
  const [trackerPaidAt, setTrackerPaidAt] = useState("");
  const [trackerStartedAt, setTrackerStartedAt] = useState("");
  const [trackerDueAt, setTrackerDueAt] = useState("");
  const [trackerStatus, setTrackerStatus] = useState<Rental["status"]>("reserved");
  const [trackerSaving, setTrackerSaving] = useState(false);
  const formRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    api
      .getShopSettings(controller.signal)
      .then(setShop)
      .catch((cause) => {
        if (controller.signal.aborted) return;
        toast.error(
          cause instanceof ApiError ? cause.message : "Could not load shop status.",
        );
      });
    return () => controller.abort();
  }, []);

  const saveShop = async (isOpen: boolean) => {
    setShopBusy(true);
    try {
      const next = await api.updateShopSettings({
        is_open: isOpen,
        reason: isOpen ? null : closeReason.trim() || null,
      });
      setShop(next);
      setCloseReason("");
      window.dispatchEvent(new CustomEvent("shop-settings", { detail: next }));
      toast.success(isOpen ? "Shop is open" : "Shop is closed");
    } catch (cause) {
      toast.error(
        cause instanceof ApiError ? cause.message : "Could not update shop status.",
      );
    } finally {
      setShopBusy(false);
    }
  };

  const openAnyway = async () => {
    setShopBusy(true);
    try {
      const next = await api.openShopAnyway();
      setShop(next);
      window.dispatchEvent(new CustomEvent("shop-settings", { detail: next }));
      toast.success("Counter override is on until the window ends");
    } catch (cause) {
      toast.error(
        cause instanceof ApiError ? cause.message : "Could not override the schedule.",
      );
    } finally {
      setShopBusy(false);
    }
  };

  const resetForm = () => {
    setName("");
    setDailyRate("");
    setWeeklyRate("");
    setImageUrl("");
    setPhotoName("");
    setType("japanese");
    setStatus("available");
    setAdding(false);
    setEditing(null);
  };

  const startEdit = (bike: Bike) => {
    setAdding(false);
    setEditing(bike);
    setName(bike.name);
    setType(bike.type);
    setDailyRate(bike.daily_rate);
    setWeeklyRate(bike.weekly_rate ?? "");
    setImageUrl(bike.image_url ?? "");
    setPhotoName("");
    setStatus(bike.status === "rented" ? "available" : bike.status);
  };

  useEffect(() => {
    if (!adding && !editing) return;
    window.scrollTo({ top: 0, behavior: "smooth" });
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [adding, editing]);

  const counts = useMemo(() => {
    const tally = { available: 0, rented: 0, maintenance: 0, retired: 0 };
    for (const bike of bikes ?? []) tally[bike.status] += 1;
    return tally;
  }, [bikes]);

  const visibleBikes = useMemo(() => {
    const rows = bikes ?? [];
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((bike) => {
      const haystack = [
        bike.name,
        bike.type,
        BIKE_TYPE_LABELS[bike.type],
        bike.status,
        BIKE_STATUS_LABELS[bike.status],
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [bikes, query]);

  const visibleUsers = useMemo(() => {
    const rows = users ?? [];
    const needle = userQuery.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter((account) => {
      const haystack = [account.name, account.email, account.role, ROLE_LABELS[account.role]]
        .join(" ")
        .toLowerCase();
      return haystack.includes(needle);
    });
  }, [users, userQuery]);

  const auditPages = Math.max(
    1,
    Math.ceil((auditLogs?.total ?? 0) / (auditLogs?.page_size ?? 25)),
  );

  const weeklyTracker = useMemo(() => {
    const rows = reservations ?? [];
    const extensions = rows.filter((booking) => booking.booking_type === "extension");

    return rows
      .filter(
        (booking) =>
          booking.booking_type === "new" && booking.rate_selected === "weekly",
      )
      .flatMap((booking) =>
        booking.rentals.map((rental) => ({
          booking,
          rental,
          extensions: extensions
            .filter((extension) => extension.rental_id === rental.id)
            .sort((a, b) => (a.created_at ?? "").localeCompare(b.created_at ?? "")),
        })),
      )
      .sort((a, b) =>
        (b.rental.released_at ?? b.booking.created_at ?? "").localeCompare(
          a.rental.released_at ?? a.booking.created_at ?? "",
        ),
      );
  }, [reservations]);

  const openTrackerEditor = (booking: StaffBooking, rental: Rental) => {
    if (editingTrackerId === rental.id) {
      setEditingTrackerId(null);
      return;
    }
    setEditingTrackerId(rental.id);
    setTrackerPaidAt(isoToLocalDateTime(booking.paid_at));
    setTrackerStartedAt(isoToLocalDateTime(rental.released_at));
    setTrackerDueAt(isoToLocalDateTime(rental.due_at));
    setTrackerStatus(rental.status);
  };

  const saveTrackerEdit = async (booking: StaffBooking, rental: Rental) => {
    const body: { paid_at?: string; released_at?: string; due_at?: string } = {};
    if (booking.paid_at && trackerPaidAt) {
      body.paid_at = localDateTimeToIso(trackerPaidAt);
    }
    if (rental.released_at && trackerStartedAt) {
      body.released_at = localDateTimeToIso(trackerStartedAt);
    }
    if (rental.due_at && trackerDueAt) {
      body.due_at = localDateTimeToIso(trackerDueAt);
    }
    const statusChanged = trackerStatus !== rental.status;
    if (!Object.keys(body).length && !statusChanged) {
      toast.warning("Nothing changed");
      return;
    }
    setTrackerSaving(true);
    try {
      if (Object.keys(body).length) {
        await api.updateWeeklyRental(rental.id, body);
      }
      if (statusChanged) {
        if (rental.status === "reserved" && trackerStatus === "active") {
          await api.releaseBooking(booking.id);
        } else if (
          (rental.status === "active" || rental.status === "overdue") &&
          trackerStatus === "returned"
        ) {
          await api.returnRental(rental.id);
        } else {
          throw new ApiError(400, "That rental status change is not allowed.");
        }
      }
      toast.success("Weekly tracker updated");
      setEditingTrackerId(null);
      reloadReservations();
      reloadAudit();
    } catch (cause) {
      toast.error(
        cause instanceof ApiError ? cause.message : "Could not update the tracker.",
      );
    } finally {
      setTrackerSaving(false);
    }
  };

  const patchUser = async (account: User, body: { role?: RoleName; is_active?: boolean }, label: string) => {
    setUserBusyId(account.id);
    try {
      await api.updateAdminUser(account.id, body);
      toast.success(label);
      reloadUsers();
    } catch (cause) {
      toast.error(
        cause instanceof ApiError ? cause.message : "Could not update the user.",
      );
    } finally {
      setUserBusyId(null);
    }
  };

  const saveBike = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (editing) {
        await api.updateAdminBike(editing.id, {
          name: name.trim(),
          type,
          daily_rate: dailyRate,
          weekly_rate: weeklyRate.trim() ? weeklyRate : null,
          image_url: imageUrl.trim() ? imageUrl.trim() : null,
          ...(editing.status === "rented" ? {} : { status }),
        });
        toast.success("Bike updated");
      } else {
        await api.createAdminBike({
          name: name.trim(),
          type,
          daily_rate: dailyRate,
          weekly_rate: weeklyRate.trim() ? weeklyRate : null,
          image_url: imageUrl.trim() ? imageUrl.trim() : null,
          status,
        });
        toast.success("Bike added");
      }
      resetForm();
      reload();
    } catch (cause) {
      toast.error(
        cause instanceof ApiError
          ? cause.message
          : editing
            ? "Could not update bike."
            : "Could not add bike.",
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="product-layout admin-layout">
      <MobileTabBar
        label="Admin sections"
        active={screen}
        onSelect={setScreen}
        items={[
          { id: "overview", label: "Overview", icon: <LayoutDashboard size={20} /> },
          { id: "tracker", label: "Tracker", icon: <CalendarDays size={20} /> },
          { id: "bikes", label: "Bikes", icon: <BikeIcon size={20} /> },
          { id: "users", label: "Users", icon: <Users size={20} /> },
          { id: "audit", label: "Audit", icon: <ClipboardCheck size={20} /> },
        ]}
      />
      <aside className="app-sidebar admin-sidebar">
        <div className="admin-lockup">
          <span className="admin-badge">
            <LayoutDashboard size={17} />
          </span>
          <div>
            <strong>Muñoz HQ</strong>
            <small>Admin workspace</small>
          </div>
        </div>
        <div className="sidebar-nav-label">Overview</div>
        <button
          className={screen === "overview" ? "sidebar-link active" : "sidebar-link"}
          type="button"
          onClick={() => setScreen("overview")}
        >
          <LayoutDashboard size={17} /> Business overview
        </button>
        <button
          className={screen === "tracker" ? "sidebar-link active" : "sidebar-link"}
          type="button"
          onClick={() => setScreen("tracker")}
        >
          <CalendarDays size={17} /> Weekly bike tracker
        </button>
        <button
          className={screen === "bikes" ? "sidebar-link active" : "sidebar-link"}
          type="button"
          onClick={() => setScreen("bikes")}
        >
          <BikeIcon size={17} /> Bike management
        </button>
        <button
          className={screen === "users" ? "sidebar-link active" : "sidebar-link"}
          type="button"
          onClick={() => setScreen("users")}
        >
          <Users size={17} /> User management
        </button>
        <button
          className={screen === "audit" ? "sidebar-link active" : "sidebar-link"}
          type="button"
          onClick={() => setScreen("audit")}
        >
          <ClipboardCheck size={17} /> Audit history
        </button>
      </aside>
      <main id="main" className="product-main">
        <section className={shop && !shop.is_open ? "admin-card shop-status-card is-closed" : "admin-card shop-status-card"}>
          <div className="card-title-row">
            <div>
              <span className="micro-label">Shop status · live</span>
              <h2>{!shop ? "…" : shop.is_open ? "Shop is open" : "Shop is closed"}</h2>
              {shop && !shop.is_open && (
                <p className="shop-closed-reason">
                  {shop.reason || "No reason given."}
                </p>
              )}
              {shop?.schedule_override_until &&
                Date.parse(shop.schedule_override_until) > Date.now() && (
                  <p className="shop-override-note">
                    Open anyway until {formatDateTimeLabel(shop.schedule_override_until)}
                  </p>
                )}
            </div>
            <Pill tone={shop && !shop.is_open ? "clay" : "sage"}>
              {!shop ? "…" : shop.is_open ? "Open" : "Closed"}
            </Pill>
          </div>
          {shop?.is_open && (
            <label className="admin-field shop-reason-field">
              <span>Reason if closing</span>
              <input
                className="admin-input"
                value={closeReason}
                onChange={(event) => setCloseReason(event.target.value)}
                placeholder="e.g. Heavy rain, pickup moved to tomorrow"
                disabled={shopBusy}
              />
            </label>
          )}
          <div className="shop-status-actions">
            <button
              className={shop && !shop.is_open ? "shop-status-button closed" : "shop-status-button"}
              type="button"
              disabled={shopBusy || !shop}
              onClick={() => shop && void saveShop(!shop.is_open)}
            >
              {shopBusy ? "Saving…" : shop?.is_open ? "Close shop" : "Open shop"}
            </button>
            <button
              className="shop-status-button"
              type="button"
              disabled={shopBusy || !shop}
              onClick={() => void openAnyway()}
            >
              Open anyway
            </button>
          </div>
        </section>

        <ShopClosuresCard />

        <div className="page-heading ops-heading">
          <div>
            <span className="micro-label">Admin workspace · {formatDateLabel(todayIso())}</span>
            <h1>
              {editing
                ? `Edit ${editing.name}.`
                : screen === "bikes"
                  ? "Bike management."
                  : screen === "tracker"
                    ? "Weekly bike tracker."
                  : screen === "users"
                    ? "User management."
                    : screen === "audit"
                      ? "Audit history."
                      : "Business overview."}
            </h1>
            <p>
              {screen === "bikes"
                ? "Fleet list first. Open the form only when you need a new bike."
                : screen === "tracker"
                  ? "Follow every weekly bike from payment and release through its current due date and extensions."
                : screen === "users"
                  ? "Promote staff, restore access, or suspend an account. You cannot demote the last admin."
                  : screen === "audit"
                    ? "Review recorded staff and admin actions, newest first."
                    : "Live fleet health and exact paid revenue across every completed payment."}
            </p>
          </div>
          {screen === "bikes" && !adding && !editing && (
            <button className="primary-button" type="button" onClick={() => setAdding(true)}>
              Add bike <ArrowUpRight size={15} />
            </button>
          )}
        </div>

        {screen === "users" && usersError && (
          <AsyncNote tone="error" message={usersError} onRetry={reloadUsers} />
        )}
        {(screen === "bikes" || screen === "overview") && error && (
          <AsyncNote tone="error" message={error} onRetry={reload} />
        )}
        {screen === "overview" && revenueError && (
          <AsyncNote tone="error" message={revenueError} onRetry={reloadRevenue} />
        )}
        {(screen === "overview" || screen === "tracker") && reservationsError && (
          <AsyncNote
            tone="error"
            message={reservationsError}
            onRetry={reloadReservations}
          />
        )}
        {screen === "audit" && auditError && (
          <AsyncNote tone="error" message={auditError} onRetry={reloadAudit} />
        )}

        {screen === "overview" && !error && (
          <>
            <section className="admin-card status-card">
              <div className="card-title-row">
                <div>
                  <span className="micro-label">Bike lifecycle · live</span>
                  <h2>Inventory health</h2>
                </div>
                <Pill tone="sage">{bikes?.length ?? 0} in fleet</Pill>
              </div>
              {(
                [
                  ["Available", counts.available, "sage"],
                  ["Rented", counts.rented, "navy"],
                  ["Maintenance", counts.maintenance, "stone"],
                  ["Retired", counts.retired, "muted"],
                ] as const
              ).map(([label, value, tone]) => (
                <div className="lifecycle-row" key={label}>
                  <span>
                    <i className={`legend-swatch ${tone}-swatch`} />
                    {label}
                  </span>
                  <strong>{loading ? "…" : value}</strong>
                  <div className="lifecycle-track">
                    <i
                      className={`${tone}-track`}
                      style={{
                        width: `${
                          bikes?.length ? (value / bikes.length) * 100 : 0
                        }%`,
                      }}
                    />
                  </div>
                </div>
              ))}
            </section>

            {!revenueError && (
              <section className="admin-metrics revenue-metrics" aria-busy={revenueLoading}>
                <article className="admin-metric-card main-metric">
                  <span className="metric-icon navy-icon">
                    <WalletCards size={17} />
                  </span>
                  <span className="micro-label">Exact paid revenue</span>
                  <strong>{revenueLoading ? "…" : formatPeso(revenue?.total)}</strong>
                  <small>All completed cash and GCash payments</small>
                </article>
                <article className="admin-metric-card">
                  <span className="metric-icon sage-icon">
                    <CreditCard size={17} />
                  </span>
                  <span className="micro-label">Cash</span>
                  <strong>
                    {revenueLoading ? "…" : formatPeso(revenue?.by_payment_method.cash)}
                  </strong>
                  <small>Recorded at pickup</small>
                </article>
                <article className="admin-metric-card">
                  <span className="metric-icon clay-icon">
                    <FileCheck2 size={17} />
                  </span>
                  <span className="micro-label">GCash</span>
                  <strong>
                    {revenueLoading ? "…" : formatPeso(revenue?.by_payment_method.gcash)}
                  </strong>
                  <small>Verified receipt payments</small>
                </article>
                <article className="admin-metric-card">
                  <span className="micro-label">Daily rate</span>
                  <strong>{revenueLoading ? "…" : formatPeso(revenue?.by_rate.daily)}</strong>
                  <small>Paid daily bookings</small>
                </article>
                <article className="admin-metric-card">
                  <span className="micro-label">Weekly rate</span>
                  <strong>{revenueLoading ? "…" : formatPeso(revenue?.by_rate.weekly)}</strong>
                  <small>Paid weekly bookings</small>
                </article>
              </section>
            )}

            <section className="admin-card reservations-table">
              <div className="card-title-row">
                <div>
                  <span className="micro-label">Latest activity · live</span>
                  <h2>Reservations</h2>
                </div>
                <Pill tone="stone">{reservations?.length ?? 0} total</Pill>
              </div>
              {reservationsLoading && !reservations ? (
                <div className="async-note" role="status">
                  <ClipboardCheck size={15} />
                  <span>Loading reservations…</span>
                </div>
              ) : reservations?.length ? (
                reservations.slice(0, 5).map((item) => {
                  const status = deskStatus(item);
                  return (
                    <div className="table-row admin-reservation-row" key={item.id}>
                      <strong>{item.booking_ref ?? item.id.slice(0, 8)}</strong>
                      <span>{item.customer_name}</span>
                      <span>
                        {item.rentals
                          .map((rental) => rental.bike_name ?? "Bike")
                          .join(", ") || "No bikes"}
                      </span>
                      <Pill tone={status.tone}>{status.label}</Pill>
                      <span>
                        {item.payment_method === "cash"
                          ? "Cash at counter"
                          : `${formatPeso(item.total_price)} · GCash`}
                      </span>
                    </div>
                  );
                })
              ) : (
                <div className="async-note" role="status">
                  <ClipboardCheck size={15} />
                  <span>No reservations yet.</span>
                </div>
              )}
            </section>
          </>
        )}

        {screen === "tracker" && !reservationsError && (
          <section className="admin-card weekly-tracker-card">
            <div className="card-title-row">
              <div>
                <span className="micro-label">Weekly rentals · live</span>
                <h2>Bike tracker</h2>
              </div>
              <Pill tone="stone">{weeklyTracker.length} bikes</Pill>
            </div>

            {reservationsLoading && !reservations ? (
              <div className="async-note" role="status">
                <CalendarDays size={15} />
                <span>Loading weekly rentals…</span>
              </div>
            ) : weeklyTracker.length ? (
              <div className="weekly-tracker-list">
                {weeklyTracker.map(({ booking, rental, extensions }) => (
                  <article className="weekly-tracker-row" key={rental.id}>
                    <button
                      className="weekly-tracker-summary"
                      type="button"
                      aria-expanded={editingTrackerId === rental.id}
                      onClick={() => openTrackerEditor(booking, rental)}
                    >
                      <div className="weekly-tracker-bike">
                        <span className="weekly-tracker-photo">
                          <BikeArt
                            type={rental.bike_type ?? "japanese"}
                            imageUrl={rental.bike_image_url}
                            alt={rental.bike_name ?? "Rental bike"}
                          />
                        </span>
                        <div>
                          <strong>{rental.bike_name ?? "Bike"}</strong>
                          <span>{booking.customer_name}</span>
                          <small>{booking.customer_email}</small>
                        </div>
                      </div>
                      <dl className="weekly-tracker-dates">
                        <div>
                          <dt>Paid</dt>
                          <dd>
                            {booking.payment_status === "paid"
                              ? formatDateTimeLabel(booking.paid_at) ?? "Paid (time unavailable)"
                              : PAYMENT_STATUS_LABELS[booking.payment_status]}
                          </dd>
                        </div>
                        <div>
                          <dt>Started</dt>
                          <dd>{formatDateTimeLabel(rental.released_at) ?? "Not released"}</dd>
                        </div>
                        <div>
                          <dt>Current end</dt>
                          <dd>{formatDateTimeLabel(rental.due_at) ?? "Not set"}</dd>
                        </div>
                        <div>
                          <dt>Status</dt>
                          <dd>{RENTAL_STATUS_LABELS[rental.status]}</dd>
                        </div>
                      </dl>
                      <div className="weekly-tracker-extensions">
                        <strong>
                          Extensions {extensions.length ? `(${extensions.length})` : ""}
                        </strong>
                        {extensions.length ? (
                          extensions.map((extension) => (
                            <span key={extension.id}>
                              {extension.rate_selected === "weekly" ? "7 days" : "1 day"} ·{" "}
                              {PAYMENT_STATUS_LABELS[extension.payment_status]} ·{" "}
                              {extension.extension_applied_at
                                ? `applied ${formatDateTimeLabel(extension.extension_applied_at) ?? ""}`
                                : "awaiting approval"}
                            </span>
                          ))
                        ) : (
                          <span>No extension requests</span>
                        )}
                      </div>
                    </button>
                    {editingTrackerId === rental.id && (
                      <div className="weekly-tracker-editor">
                        <label className="admin-field">
                          <span>Payment time</span>
                          <input
                            className="admin-input"
                            type="datetime-local"
                            value={trackerPaidAt}
                            disabled={!booking.paid_at || trackerSaving}
                            onChange={(event) => setTrackerPaidAt(event.target.value)}
                          />
                        </label>
                        <label className="admin-field">
                          <span>Start time</span>
                          <input
                            className="admin-input"
                            type="datetime-local"
                            value={trackerStartedAt}
                            disabled={!rental.released_at || trackerSaving}
                            onChange={(event) => setTrackerStartedAt(event.target.value)}
                          />
                        </label>
                        <label className="admin-field">
                          <span>Current end time</span>
                          <input
                            className="admin-input"
                            type="datetime-local"
                            value={trackerDueAt}
                            disabled={!rental.due_at || trackerSaving}
                            onChange={(event) => setTrackerDueAt(event.target.value)}
                          />
                        </label>
                        <label className="admin-field">
                          <span>Rental status</span>
                          <select
                            className="admin-input"
                            value={trackerStatus}
                            disabled={trackerSaving || rental.status === "returned"}
                            onChange={(event) =>
                              setTrackerStatus(event.target.value as Rental["status"])
                            }
                          >
                            <option value={rental.status}>
                              {RENTAL_STATUS_LABELS[rental.status]}
                            </option>
                            {rental.status === "reserved" && (
                              <option value="active">Active</option>
                            )}
                            {(rental.status === "active" || rental.status === "overdue") && (
                              <option value="returned">Returned</option>
                            )}
                          </select>
                        </label>
                        <div className="weekly-tracker-editor-actions">
                          <button
                            className="primary-button"
                            type="button"
                            disabled={trackerSaving}
                            onClick={() => void saveTrackerEdit(booking, rental)}
                          >
                            {trackerSaving ? "Saving…" : "Save corrections"}
                          </button>
                          <button
                            className="ghost-action"
                            type="button"
                            disabled={trackerSaving}
                            onClick={() => setEditingTrackerId(null)}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <div className="async-note" role="status">
                <CalendarDays size={15} />
                <span>No weekly bike rentals yet.</span>
              </div>
            )}
          </section>
        )}

        {screen === "audit" && !auditError && (
          <section className="admin-card audit-card">
            <div className="card-title-row">
              <div>
                <span className="micro-label">Recorded actions · live</span>
                <h2>Audit history</h2>
              </div>
              <Pill tone="stone">{auditLogs?.total ?? 0} entries</Pill>
            </div>

            {auditLoading && !auditLogs ? (
              <div className="async-note" role="status">
                <ClipboardCheck size={15} />
                <span>Loading audit history…</span>
              </div>
            ) : auditLogs?.items.length ? (
              <>
                <div className="table-head audit-table-head" aria-hidden="true">
                  <span>Action</span>
                  <span>Actor</span>
                  <span>Target</span>
                  <span>Recorded</span>
                </div>
                {auditLogs.items.map((entry) => (
                  <div className="table-row audit-table-row" key={entry.id}>
                    <strong>{auditActionLabel(entry.action)}</strong>
                    <span title={entry.actor_email ?? undefined}>
                      {entry.actor_name ?? entry.actor_email ?? "System"}
                    </span>
                    <span>
                      {entry.target_table}
                      {entry.target_id ? ` · ${entry.target_id.slice(0, 8)}` : ""}
                    </span>
                    <span>{formatDateTimeLabel(entry.created_at) ?? "Time unavailable"}</span>
                  </div>
                ))}
              </>
            ) : (
              <div className="async-note" role="status">
                <ClipboardCheck size={15} />
                <span>No audit entries have been recorded yet.</span>
              </div>
            )}

            <div className="audit-pagination">
              <button
                className="ghost-action"
                type="button"
                disabled={auditPage <= 1 || auditLoading}
                onClick={() => setAuditPage((page) => Math.max(1, page - 1))}
              >
                Previous
              </button>
              <span>
                Page {auditPage} of {auditPages}
              </span>
              <button
                className="ghost-action"
                type="button"
                disabled={auditPage >= auditPages || auditLoading}
                onClick={() => setAuditPage((page) => Math.min(auditPages, page + 1))}
              >
                Next
              </button>
            </div>
          </section>
        )}

        {screen === "bikes" && (
          <>
            {(adding || editing) && (
            <section className="admin-card" ref={formRef}>
              <div className="card-title-row">
                <div>
                  <span className="micro-label">
                    {editing ? "Edit inventory" : "New inventory"}
                  </span>
                  <h2>{editing ? `Edit ${editing.name}` : "Add a bike"}</h2>
                </div>
                <button
                  className="ghost-action"
                  type="button"
                  onClick={resetForm}
                >
                  Cancel
                </button>
              </div>
              <form className="admin-bike-form" onSubmit={saveBike}>
                <label className="admin-field">
                  <span>Name</span>
                  <input
                    className="admin-input"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    required
                    placeholder="e.g. Japanese 04"
                  />
                </label>
                <label className="admin-field">
                  <span>Type</span>
                  <select
                    className="admin-input"
                    value={type}
                    onChange={(event) => setType(event.target.value as BikeType)}
                  >
                    {BIKE_TYPES.map((value) => (
                      <option key={value} value={value}>
                        {BIKE_TYPE_LABELS[value]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="admin-field">
                  <span>Daily rate</span>
                  <input
                    className="admin-input"
                    value={dailyRate}
                    onChange={(event) => setDailyRate(event.target.value)}
                    required
                    inputMode="decimal"
                    placeholder="150.00"
                  />
                </label>
                <label className="admin-field">
                  <span>Weekly rate</span>
                  <input
                    className="admin-input"
                    value={weeklyRate}
                    onChange={(event) => setWeeklyRate(event.target.value)}
                    inputMode="decimal"
                    placeholder="Optional"
                  />
                </label>
                <div className="admin-field admin-field-wide">
                  <span>Photo</span>
                  <label
                    className={
                      imageUrl
                        ? "admin-photo-picker has-photo"
                        : "admin-photo-picker"
                    }
                  >
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingPhoto}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (!file) return;
                        if (!file.type.startsWith("image/")) {
                          toast.warning("Use an image", {
                            description: "PNG, JPG, or WEBP.",
                          });
                          return;
                        }
                        if (file.size > 8 * 1024 * 1024) {
                          toast.warning("Image is too large", {
                            description: "Keep it under 8 MB.",
                          });
                          return;
                        }
                        setUploadingPhoto(true);
                        void api
                          .uploadBikePhoto(file)
                          .then(({ url }) => {
                            setImageUrl(url);
                            setPhotoName(file.name);
                          })
                          .catch((cause) => {
                            setImageUrl("");
                            setPhotoName("");
                            toast.error(
                              cause instanceof ApiError
                                ? cause.message
                                : "Could not upload the photo.",
                            );
                          })
                          .finally(() => setUploadingPhoto(false));
                      }}
                    />
                    {imageUrl ? (
                      <img className="admin-photo-thumb" src={imageUrl} alt="" />
                    ) : null}
                    <span className="admin-photo-hint">
                      {uploadingPhoto
                        ? "Uploading…"
                        : imageUrl
                          ? photoName || "Tap photo to replace"
                          : "Tap to add a photo"}
                    </span>
                  </label>
                </div>
                <label className="admin-field">
                  <span>Status</span>
                  {editing?.status === "rented" ? (
                    <input className="admin-input" value="Rented" disabled />
                  ) : (
                    <select
                      className="admin-input"
                      value={status}
                      onChange={(event) =>
                        setStatus(event.target.value as Exclude<BikeStatus, "rented">)
                      }
                    >
                      <option value="available">Available</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="retired">Retired</option>
                    </select>
                  )}
                </label>
                <button className="primary-button" type="submit" disabled={busy}>
                  {busy ? "Saving…" : editing ? "Save changes" : "Save bike"}{" "}
                  <ArrowUpRight size={15} />
                </button>
              </form>
            </section>
            )}

            <section className="admin-card">
              <div className="card-title-row">
                <div>
                  <span className="micro-label">Fleet · live</span>
                  <h2>All bikes</h2>
                </div>
                <Pill tone="sage">
                  {query.trim()
                    ? `${visibleBikes.length} of ${bikes?.length ?? 0}`
                    : (bikes?.length ?? 0)}
                </Pill>
              </div>
              <div className="ops-toolbar">
                <input
                  className="ops-search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search name, type, or status…"
                  aria-label="Search bikes"
                />
              </div>
              {loading && !bikes && <AsyncNote message="Loading fleet…" />}
              {!loading && bikes && visibleBikes.length === 0 && (
                <AsyncNote
                  message={
                    query.trim()
                      ? `No bikes match “${query.trim()}”.`
                      : "No bikes in the fleet yet."
                  }
                />
              )}
              {visibleBikes.map((bike) => (
                <div
                  className={
                    editing?.id === bike.id
                      ? "table-row bike-table-row focused"
                      : "table-row bike-table-row"
                  }
                  key={bike.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => startEdit(bike)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      startEdit(bike);
                    }
                  }}
                >
                  <div className="table-bike">
                    <ClickableBikePhoto
                      className="table-bike-photo"
                      type={bike.type}
                      imageUrl={bike.image_url}
                      alt={bike.name}
                    />
                    <strong>{bike.name}</strong>
                  </div>
                  <span>{BIKE_TYPE_LABELS[bike.type]}</span>
                  <span>{formatPeso(bike.daily_rate)}</span>
                  <Pill tone={bike.status === "available" ? "sage" : "muted"}>
                    {BIKE_STATUS_LABELS[bike.status]}
                  </Pill>
                  <span className="text-button">Edit</span>
                </div>
              ))}
            </section>
          </>
        )}

        {screen === "users" && (
          <section className="admin-card">
            <div className="card-title-row">
              <div>
                <span className="micro-label">Accounts · live</span>
                <h2>All users</h2>
              </div>
              <Pill tone="sage">
                {userQuery.trim()
                  ? `${visibleUsers.length} of ${users?.length ?? 0}`
                  : (users?.length ?? 0)}
              </Pill>
            </div>
            <div className="ops-toolbar">
              <input
                className="ops-search"
                value={userQuery}
                onChange={(event) => setUserQuery(event.target.value)}
                placeholder="Search name, email, or role…"
                aria-label="Search users"
              />
            </div>
            {usersLoading && !users && <AsyncNote message="Loading users…" />}
            {!usersLoading && users && visibleUsers.length === 0 && (
              <AsyncNote
                message={
                  userQuery.trim()
                    ? `No users match “${userQuery.trim()}”.`
                    : "No users yet."
                }
              />
            )}
            <div className="user-list">
              {visibleUsers.map((account) => {
                const mine = account.id === profile?.id;
                const initials = account.name
                  .split(/\s+/)
                  .filter(Boolean)
                  .slice(0, 2)
                  .map((part) => part[0]?.toUpperCase())
                  .join("");
                return (
                  <div
                    className={account.is_active ? "user-row" : "user-row is-inactive"}
                    key={account.id}
                  >
                    <span className="avatar">{initials || "MB"}</span>
                    <div>
                      <strong>
                        {account.name}
                        {mine ? " (you)" : ""}
                      </strong>
                      <span>{account.email}</span>
                    </div>
                    <select
                      className="admin-input"
                      value={account.role}
                      disabled={mine || userBusyId === account.id}
                      aria-label={`Role for ${account.name}`}
                      onChange={(event) => {
                        const role = event.target.value as RoleName;
                        void patchUser(
                          account,
                          { role },
                          `${account.name} is now ${ROLE_LABELS[role].toLowerCase()}`,
                        );
                      }}
                    >
                      {(Object.keys(ROLE_LABELS) as RoleName[]).map((role) => (
                        <option key={role} value={role}>
                          {ROLE_LABELS[role]}
                        </option>
                      ))}
                    </select>
                    <button
                      className="text-button"
                      type="button"
                      disabled={mine || userBusyId === account.id}
                      onClick={() =>
                        void patchUser(
                          account,
                          { is_active: !account.is_active },
                          account.is_active
                            ? `${account.name} suspended`
                            : `${account.name} restored`,
                        )
                      }
                    >
                      {account.is_active ? "Suspend" : "Restore"}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

// =============================================================================
// Root
// =============================================================================

export default function Home() {
  const { session, loading, error, configured } = useAuth();
  const [view, setView] = useState<View>("landing");
  const [stylePage, setStylePage] = useState<BikeType | null>(null);
  const [cart, setCart] = useState<Bike[]>([]);
  const [pickupDate, setPickupDate] = useState<string | null>(null);
  const [pickupTime, setPickupTime] = useState(DEFAULT_PICKUP_TIME);
  const [rate, setRate] = useState<RateSelected>("daily");
  const [authOpen, setAuthOpen] = useState(false);
  const [customerScreen, setCustomerScreen] = useState("booking");
  const skipHistoryPush = useRef(true);

  useEffect(() => {
    const snapshot: AppHistoryState = { view, stylePage, customerScreen };
    if (skipHistoryPush.current) {
      skipHistoryPush.current = false;
      window.history.replaceState(snapshot, "", window.location.pathname);
      return;
    }
    const current = window.history.state as AppHistoryState | null;
    if (current && appHistoryKey(current) === appHistoryKey(snapshot)) return;
    window.history.pushState(snapshot, "", window.location.pathname);
  }, [view, stylePage, customerScreen]);

  useEffect(() => {
    const onPop = (event: PopStateEvent) => {
      const next = event.state as AppHistoryState | null;
      skipHistoryPush.current = true;
      setView(next?.view ?? "landing");
      setStylePage(next?.stylePage ?? null);
      setCustomerScreen(next?.customerScreen ?? "booking");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const goToBooking = (screen: string) => {
    if (!session) {
      setAuthOpen(true);
      return;
    }
    setCustomerScreen(screen);
    setView("customer");
  };

  const requestView = (next: View) => {
    if (next === "customer") {
      goToBooking(cart.length ? "booking" : "rides");
      return;
    }
    setView(next);
  };

  return (
    <ImagePreviewProvider>
    <div className="app-shell">
      <AppHeader view={view} setView={requestView} onRequestSignIn={() => setAuthOpen(true)} />

      {session && error && (
        <div style={{ padding: "0 var(--shell-pad, 24px)" }}>
          <AsyncNote tone="error" message={error} />
        </div>
      )}

      {view === "landing" && (
        <LandingView
          onBook={(type) => {
            setStylePage(type ?? null);
            setView("selection");
          }}
        />
      )}

      {view === "selection" && (
        <SelectionView
          cart={cart}
          setCart={setCart}
          stylePage={stylePage}
          setStylePage={setStylePage}
          pickupDate={pickupDate}
          setPickupDate={setPickupDate}
          rate={rate}
          onContinue={() => goToBooking("booking")}
        />
      )}

      {view === "customer" &&
        (loading && !session ? (
          <main id="main" className="product-main">
            <AsyncNote message="Checking your session…" />
          </main>
        ) : (
          <CustomerView
            cart={cart}
            setCart={setCart}
            pickupDate={pickupDate}
            setPickupDate={setPickupDate}
            pickupTime={pickupTime}
            setPickupTime={setPickupTime}
            rate={rate}
            setRate={setRate}
            screen={customerScreen}
            setScreen={setCustomerScreen}
            onBrowse={() => setView("selection")}
          />
        ))}

      {(view === "landing" || view === "selection" || view === "customer") &&
        !(view === "customer" && customerScreen === "booking" && cart.length > 0) && (
          <MobileTabBar
            label="Pages"
            active={view === "customer" ? "rides" : view}
            onSelect={(id) => (id === "rides" ? goToBooking("rides") : setView(id))}
            items={[
              { id: "landing", label: "Home", icon: <House size={20} /> },
              { id: "selection", label: "Bikes", icon: <BikeIcon size={20} /> },
              { id: "rides", label: "My rides", icon: <Ticket size={20} /> },
            ]}
          />
        )}

      {view === "staff" && <StaffView />}
      {view === "admin" && <AdminView />}

      {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} />}

      {!configured && (
        <div className="prototype-disclaimer">
          <span>
            <Settings2 size={12} /> Auth not configured
          </span>
          <span>
            Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Frontend/.env to enable
            sign-in and booking.
          </span>
        </div>
      )}
    </div>
    </ImagePreviewProvider>
  );
}
