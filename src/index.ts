import {
  checkCsrf, handleLogin, handleLogout, handleMe, json, resolveSession, type Env,
} from "./auth";
import { handleBranchUnlock, handleBranches } from "./branches";
import { handleCatalog } from "./catalog";
import { handleDrugs } from "./drugs";

const UNSAFE = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// Verifier role is deny-by-default: only these path/method pairs are allowed.
const VERIFIER_ROUTES: Record<string, string> = {
  "/api/auth/logout": "POST",
  "/api/auth/me": "GET",
  "/api/payments/expected": "GET",
  "/api/payments/verify": "POST",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
    const method = request.method;

    // Public routes: no session exists yet.
    if (path === "/api/auth/login" && method === "POST") return handleLogin(request, env);
    if (path === "/api/branches/unlock" && method === "POST") return handleBranchUnlock(request, env);

    const session = await resolveSession(request, env);
    if (!session) return json({ detail: "Not authenticated" }, 401);

    if (UNSAFE.has(method) && !checkCsrf(request)) {
      return json({ detail: "CSRF token missing or invalid" }, 403);
    }

    if (session.user.role === "verifier" && VERIFIER_ROUTES[path] !== method) {
      return json({ detail: "Forbidden" }, 403);
    }

    if (path === "/api/auth/logout" && method === "POST") return handleLogout(env, session);
    if (path === "/api/auth/me" && method === "GET") return handleMe(request, session);

    const branches = await handleBranches(request, env, session);
    if (branches) return branches;

    const drugs = await handleDrugs(request, env, session);
    if (drugs) return drugs;

    const catalog = await handleCatalog(request, env, session);
    if (catalog) return catalog;

    return json({ detail: "Not found" }, 404);
  },
};