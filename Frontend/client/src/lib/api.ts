import { getAccessToken } from "@/lib/supabase";
import type {
  AuditLogPage,
  Bike,
  BikeCreate,
  BikeType,
  BikeUpdate,
  ShopSettings,
  ShopUpdate,
  ShopClosure,
  ShopClosureCreate,
  ClosurePreview,
  Booking,
  BookingCreate,
  ExtensionCreate,
  RateSelected,
  RevenueReport,
  Rental,
  StaffBooking,
  SwapDecision,
  SwapRequest,
  User,
  UserUpdate,
  WeeklyRentalUpdate,
} from "@/lib/types";

const BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || "http://localhost:8000"
).replace(/\/+$/, "");

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function unreachable(): ApiError {
  return new ApiError(
    0,
    `Cannot reach the API at ${BASE_URL}. It may be waking up — wait a few seconds and try again.`,
  );
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  /** Send the Supabase access token; requests fail fast when signed out. */
  auth?: boolean;
  query?: Record<string, string | number | undefined | null>;
  signal?: AbortSignal;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = "GET", body, auth = false, query, signal } = options;

  const url = new URL(`${BASE_URL}${path}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  }

  const headers: Record<string, string> = {};
  const isForm = typeof FormData !== "undefined" && body instanceof FormData;
  // Let the browser set the multipart boundary. JSON still needs the header.
  if (body !== undefined && !isForm) headers["Content-Type"] = "application/json";

  if (auth) {
    const token = await getAccessToken();
    if (!token) throw new ApiError(401, "Please sign in to continue.");
    headers.Authorization = `Bearer ${token}`;
  }

  const init: RequestInit = {
    method,
    headers,
    body:
      body === undefined
        ? undefined
        : isForm
          ? (body as FormData)
          : JSON.stringify(body),
    signal,
  };

  let response: Response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    // Render's free proxy 502s without CORS (browser reports a network error).
    // Wake the service and retry once. FormData can only be sent once.
    if (!isForm) {
      try {
        await fetch(`${BASE_URL}/health`, { method: "GET" });
        response = await fetch(url, init);
      } catch (retryError) {
        if (retryError instanceof DOMException && retryError.name === "AbortError") {
          throw retryError;
        }
        throw unreachable();
      }
    } else {
      throw unreachable();
    }
  }

  if (response.status === 204) return undefined as T;

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new ApiError(response.status, extractDetail(payload, response.status));
  }

  return payload as T;
}

/** FastAPI puts errors in `detail`, either a string or a list of validation objects. */
function extractDetail(payload: unknown, status: number): string {
  if (payload && typeof payload === "object" && "detail" in payload) {
    const detail = (payload as { detail: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      const messages = detail
        .map((item) =>
          item && typeof item === "object" && "msg" in item
            ? String((item as { msg: unknown }).msg)
            : null,
        )
        .filter(Boolean);
      if (messages.length) return messages.join("; ");
    }
  }
  return `Request failed with status ${status}.`;
}

export const api = {
  health: () => request<{ status: string }>("/health"),

  listAdminBikes: (signal?: AbortSignal) =>
    request<Bike[]>("/admin/bikes", { auth: true, signal }),

  createAdminBike: (body: BikeCreate) =>
    request<Bike>("/admin/bikes", { method: "POST", body, auth: true }),

  updateAdminBike: (id: string, body: BikeUpdate) =>
    request<Bike>(`/admin/bikes/${id}`, { method: "PATCH", body, auth: true }),

  getShopSettings: (signal?: AbortSignal) =>
    request<ShopSettings>("/shop/settings", { signal }),

  listShopClosures: (signal?: AbortSignal) =>
    request<ShopClosure[]>("/shop/closures", { signal }),

  updateShopSettings: (body: ShopUpdate) =>
    request<ShopSettings>("/admin/shop/settings", { method: "PUT", body, auth: true }),

  openShopAnyway: () =>
    request<ShopSettings>("/admin/shop/open-anyway", { method: "POST", auth: true }),

  listAdminClosures: (signal?: AbortSignal) =>
    request<ShopClosure[]>("/admin/closures", { auth: true, signal }),

  previewShopClosure: (body: ShopClosureCreate) =>
    request<ClosurePreview>("/admin/closures/preview", {
      method: "POST",
      body,
      auth: true,
    }),

  createShopClosure: (body: ShopClosureCreate) =>
    request<ShopClosure>("/admin/closures", { method: "POST", body, auth: true }),

  deleteAdminClosure: (id: string) =>
    request<void>(`/admin/closures/${id}`, { method: "DELETE", auth: true }),

  listAdminUsers: (signal?: AbortSignal) =>
    request<User[]>("/admin/users", { auth: true, signal }),

  updateAdminUser: (id: string, body: UserUpdate) =>
    request<User>(`/admin/users/${id}`, { method: "PATCH", body, auth: true }),

  updateWeeklyRental: (id: string, body: WeeklyRentalUpdate) =>
    request<void>(`/admin/weekly-rentals/${id}`, {
      method: "PATCH",
      body,
      auth: true,
    }),

  getAdminRevenue: (signal?: AbortSignal) =>
    request<RevenueReport>("/admin/reports/revenue", { auth: true, signal }),

  listAdminAuditLogs: (page = 1, pageSize = 25, signal?: AbortSignal) =>
    request<AuditLogPage>("/admin/audit-logs", {
      auth: true,
      query: { page, page_size: pageSize },
      signal,
    }),

  listBikes: (
    params: {
      type?: BikeType;
      pickup_date?: string;
      rate?: RateSelected;
    } = {},
    signal?: AbortSignal,
  ) => request<Bike[]>("/bikes", { query: params, signal }),

  me: (signal?: AbortSignal) => request<User>("/users/me", { auth: true, signal }),

  listMyBookings: (signal?: AbortSignal) =>
    request<Booking[]>("/bookings", { auth: true, signal }),

  getBooking: (id: string, signal?: AbortSignal) =>
    request<Booking>(`/bookings/${id}`, { auth: true, signal }),

  createBooking: (body: BookingCreate) =>
    request<Booking>("/bookings", { method: "POST", body, auth: true }),

  cancelBooking: (id: string) =>
    request<Booking>(`/bookings/${id}/cancel`, { method: "POST", auth: true }),

  createExtension: (rentalId: string, body: ExtensionCreate) =>
    request<Booking>(`/rentals/${rentalId}/extensions`, {
      method: "POST",
      body,
      auth: true,
    }),

  createSwapRequest: (rentalId: string, reason: string) =>
    request<SwapRequest>(`/rentals/${rentalId}/swap-requests`, {
      method: "POST",
      body: { reason },
      auth: true,
    }),

  listStaffBookings: (
    params: { q?: string; tab?: "today" | "outstanding" } = {},
    signal?: AbortSignal,
  ) =>
    request<StaffBooking[]>("/staff/bookings", {
      auth: true,
      query: params,
      signal,
    }),

  listPendingGcash: (signal?: AbortSignal) =>
    request<StaffBooking[]>("/staff/payments/pending", { auth: true, signal }),

  recordCash: (bookingId: string) =>
    request<Booking>(`/payments/${bookingId}/cash`, { method: "POST", auth: true }),

  verifyGcash: (bookingId: string, decision: "accepted" | "rejected") =>
    request<Booking>(`/staff/payments/${bookingId}/verify`, {
      method: "POST",
      body: { decision },
      auth: true,
    }),

  releaseBooking: (bookingId: string) =>
    request<Booking>(`/staff/bookings/${bookingId}/release`, {
      method: "POST",
      auth: true,
    }),

  rejectBooking: (bookingId: string) =>
    request<Booking>(`/staff/bookings/${bookingId}/reject`, {
      method: "POST",
      auth: true,
    }),

  confirmReservation: (bookingId: string) =>
    request<Booking>(`/staff/bookings/${bookingId}/confirm`, {
      method: "POST",
      auth: true,
    }),

  returnRental: (rentalId: string) =>
    request<Rental>(`/staff/rentals/${rentalId}/return`, {
      method: "POST",
      auth: true,
    }),

  approveExtension: (bookingId: string) =>
    request<Booking>(`/staff/extensions/${bookingId}/approve`, {
      method: "POST",
      auth: true,
    }),

  listSwapRequests: (signal?: AbortSignal) =>
    request<SwapRequest[]>("/staff/swap-requests", { auth: true, signal }),

  decideSwapRequest: (requestId: string, body: SwapDecision) =>
    request<SwapRequest>(`/staff/swap-requests/${requestId}/decide`, {
      method: "POST",
      body,
      auth: true,
    }),

  uploadBikePhoto: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<{ url: string }>("/uploads/bike", {
      method: "POST",
      body,
      auth: true,
    });
  },

  uploadReceipt: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<{ url: string }>("/uploads/receipt", {
      method: "POST",
      body,
      auth: true,
    });
  },
};
