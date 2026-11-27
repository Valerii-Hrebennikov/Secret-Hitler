import { DurableObject } from "cloudflare:workers";

interface Env {
  GAME_SERVER: DurableObjectNamespace<GameServerContainer>;
  WEB_ORIGIN: string;
  FIREBASE_PROJECT_ID: string;
  FIREBASE_DATABASE_ID: string;
  NEXT_PUBLIC_FIREBASE_API_KEY: string;
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: string;
  NEXT_PUBLIC_FIREBASE_APP_ID: string;
  PRIVACY_POLICY_VERSION: string;
  RESEND_FROM_EMAIL: string;
  FIREBASE_CLIENT_EMAIL?: string;
  FIREBASE_PRIVATE_KEY?: string;
  ADMIN_ALERT_EMAIL?: string;
  ADMIN_SESSION_SECRET?: string;
  RESEND_API_KEY?: string;
  SUPER_ADMIN_USERNAME?: string;
  SUPER_ADMIN_PASSWORD_SALT?: string;
  SUPER_ADMIN_PASSWORD_HASH?: string;
}

const PORT = 8080;
const STARTUP_TIMEOUT_MS = 30_000;

export class GameServerContainer extends DurableObject<Env> {
  private starting?: Promise<void>;

  async fetch(request: Request): Promise<Response> {
    this.starting ??= this.startAndWait().finally(() => { this.starting = undefined; });
    await this.starting;

    const upstream = new URL(request.url);
    upstream.protocol = "http:";
    upstream.host = "container";
    const forwarded = new Request(upstream, request);
    forwarded.headers.delete("host");
    return this.ctx.container!.getTcpPort(PORT).fetch(forwarded);
  }

  private async startAndWait(): Promise<void> {
    const container = this.ctx.container!;
    if (!container.running) {
      container.start({
        image: container.images.base,
        instance: "basic",
        enableInternet: true,
        env: {
          PORT: String(PORT),
          WEB_ORIGIN: this.env.WEB_ORIGIN,
          FIREBASE_PROJECT_ID: this.env.FIREBASE_PROJECT_ID,
          FIREBASE_DATABASE_ID: this.env.FIREBASE_DATABASE_ID,
          NEXT_PUBLIC_FIREBASE_API_KEY: this.env.NEXT_PUBLIC_FIREBASE_API_KEY,
          NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: this.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
          NEXT_PUBLIC_FIREBASE_APP_ID: this.env.NEXT_PUBLIC_FIREBASE_APP_ID,
          PRIVACY_POLICY_VERSION: this.env.PRIVACY_POLICY_VERSION,
          RESEND_FROM_EMAIL: this.env.RESEND_FROM_EMAIL,
          FIREBASE_CLIENT_EMAIL: this.env.FIREBASE_CLIENT_EMAIL ?? "",
          FIREBASE_PRIVATE_KEY: this.env.FIREBASE_PRIVATE_KEY ?? "",
          ADMIN_ALERT_EMAIL: this.env.ADMIN_ALERT_EMAIL ?? "",
          ADMIN_SESSION_SECRET: this.env.ADMIN_SESSION_SECRET ?? "",
          RESEND_API_KEY: this.env.RESEND_API_KEY ?? "",
          SUPER_ADMIN_USERNAME: this.env.SUPER_ADMIN_USERNAME ?? "",
          SUPER_ADMIN_PASSWORD_SALT: this.env.SUPER_ADMIN_PASSWORD_SALT ?? "",
          SUPER_ADMIN_PASSWORD_HASH: this.env.SUPER_ADMIN_PASSWORD_HASH ?? "",
        },
      });
    }

    await container.setInactivityTimeout(5 * 60_000);
    const port = container.getTcpPort(PORT);
    const deadline = Date.now() + STARTUP_TIMEOUT_MS;
    let lastError: unknown;
    while (Date.now() < deadline) {
      try {
        const response = await port.fetch("http://container/health", { signal: AbortSignal.timeout(2_000) });
        await response.body?.cancel();
        if (response.ok) return;
        lastError = new Error(`Health check returned ${response.status}`);
      } catch (error) {
        lastError = error;
      }
      await scheduler.wait(300);
    }
    throw new Error("Game server container did not become ready", { cause: lastError });
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.GAME_SERVER.getByName("secret-hitler-singleton").fetch(request);
  },
} satisfies ExportedHandler<Env>;
