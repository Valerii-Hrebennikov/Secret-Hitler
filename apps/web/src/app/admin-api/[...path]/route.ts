import { NextRequest } from "next/server";

export const dynamic = "force-dynamic";

const allowedMethods = new Set(["GET", "POST", "PATCH", "DELETE"]);
const allowedExactPaths = new Set([
  "auth/admin/login",
  "auth/admin/me",
  "auth/admin/logout",
  "admin/access",
  "admin/stats",
  "admin/rooms",
  "admin/users",
  "admin/reports",
]);

function isAllowedPath(path: string) {
  return allowedExactPaths.has(path)
    || /^admin\/access\/[a-f0-9-]{36}$/i.test(path)
    || /^admin\/users\/[^/]+$/.test(path);
}

async function proxy(request: NextRequest) {
  if (!allowedMethods.has(request.method)) return new Response("Method not allowed", { status: 405 });

  const apiBase = process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_SOCKET_URL;
  if (!apiBase) return Response.json({ error: "Адреса сервера не налаштована." }, { status: 503 });

  const path = request.nextUrl.pathname.replace(/^\/admin-api\/?/, "");
  if (!isAllowedPath(path)) return Response.json({ error: "Маршрут не знайдено." }, { status: 404 });

  let upstreamUrl: URL;
  try {
    const base = new URL(apiBase);
    if (process.env.NODE_ENV === "production" && base.protocol !== "https:") {
      return Response.json({ error: "Адреса сервера має використовувати HTTPS." }, { status: 503 });
    }
    upstreamUrl = new URL(`/${path}`, base.origin);
    upstreamUrl.search = request.nextUrl.search;
  } catch {
    return Response.json({ error: "Адреса сервера налаштована некоректно." }, { status: 503 });
  }

  const headers = new Headers();
  for (const name of ["content-type", "cookie"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  headers.set("origin", request.headers.get("origin") ?? request.nextUrl.origin);

  try {
    const upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      body: request.method === "GET" ? undefined : await request.arrayBuffer(),
      cache: "no-store",
      redirect: "manual",
    });
    const responseHeaders = new Headers({ "Cache-Control": "no-store" });
    const contentType = upstream.headers.get("content-type");
    const setCookie = upstream.headers.get("set-cookie");
    if (contentType) responseHeaders.set("content-type", contentType);
    if (setCookie) responseHeaders.set("set-cookie", setCookie);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return Response.json({ error: "Не вдалося зв’язатися із сервером." }, { status: 502 });
  }
}

export const GET = proxy;
export const POST = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
