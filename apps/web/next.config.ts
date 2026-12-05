import type { NextConfig } from "next";
const defaultApiOrigin = process.env.NODE_ENV === "production" ? "https://secret-hitler-api-p9hi.onrender.com" : "http://localhost:4000";
const socketOrigin = process.env.NEXT_PUBLIC_SOCKET_URL ?? process.env.NEXT_PUBLIC_API_URL ?? defaultApiOrigin;
const apiOrigin = process.env.NEXT_PUBLIC_API_URL ?? socketOrigin;
const nextConfig: NextConfig = {
  transpilePackages: ["@sho/shared"],
  async headers() {
    const headers = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      { key: "Content-Security-Policy", value: `default-src 'self'; base-uri 'self'; object-src 'none'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data: blob: https://*.googleusercontent.com; font-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline' https://apis.google.com${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}; connect-src 'self' ws: wss: http://localhost:4000 http://127.0.0.1:4000 ${socketOrigin} ${apiOrigin} https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://www.googleapis.com https://firebaseinstallations.googleapis.com https://firebaseappcheck.googleapis.com https://accounts.google.com; frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://*.google.com;` },
    ];
    if (process.env.NODE_ENV === "production") headers.push({ key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" });
    return [{ source: "/:path*", headers }];
  },
};
export default nextConfig;
