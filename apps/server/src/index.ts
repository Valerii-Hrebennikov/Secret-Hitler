import dotenv from "dotenv";
import express from "express";
import cors from "cors";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { randomInt, randomUUID, randomBytes, timingSafeEqual, createHmac, scryptSync } from "node:crypto";
import { Server } from "socket.io";
import { cert, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import type { GamePhase, Party, Policy, PresidentialPower, PublicPlayer, PublicRoom, PrivateRoleCard, PrivateMembershipCard, Role } from "@sho/shared";

dotenv.config({ path: resolve(process.cwd(), "../../.env") });

type Player = PublicPlayer & { socketId: string; sessionToken: string; userId?: string; role?: Role; chatMuted?: boolean };
const AVATARS = new Set(["detective", "diplomat", "journalist", "advisor", "observer", "agent"]);
const ACCESSORIES = new Set(["none", "hat", "glasses", "monocle", "rose", "feather"]);
const safeChoice = (value: unknown, choices: Set<string>, fallback: string) => typeof value === "string" && choices.has(value) ? value : fallback;
type Room = {
  code: string; name: string; ownerUserId?: string; createdAt: string; hostId: string; status: "lobby" | "game" | "finished"; phase: GamePhase; players: Player[];
  presidentId?: string; chancellorId?: string; proposedChancellorId?: string; previousPresidentId?: string;
  lastChancellorId?: string; resumePresidentId?: string; electionVotes: Record<string, boolean>;
  electionTracker: number; electionCount: number; liberalPolicies: number; fascistPolicies: number;
  drawPile: Policy[]; discardPile: Policy[]; presidentHand?: Policy[]; chancellorHand?: Policy[];
  pendingPower?: PresidentialPower; lastPolicy?: Policy; lastElectionVotes?: Array<{playerId:string;choice:boolean}>;
  investigatedPlayerIds: string[]; membershipCards: Record<string, PrivateMembershipCard>; policyPeek?: Policy[];
  winner?: Party; winReason?: string; message?: string;
};

const MIN_PLAYERS = 5;
const rooms = new Map<string, Room>();
const chatWarningsByPlayer = new Map<string, number>();
const firebaseProjectId = process.env.FIREBASE_PROJECT_ID ?? "";
const firebaseClientEmail = process.env.FIREBASE_CLIENT_EMAIL ?? "";
const firebasePrivateKey = (process.env.FIREBASE_PRIVATE_KEY ?? "").replace(/\\n/g, "\n");
const firebaseConfigured = Boolean(firebaseProjectId && firebaseClientEmail && firebasePrivateKey);
const firebaseApp = firebaseConfigured ? (getApps()[0] ?? initializeApp({ credential: cert({ projectId: firebaseProjectId, clientEmail: firebaseClientEmail, privateKey: firebasePrivateKey }), projectId: firebaseProjectId })) : null;
const firebaseAuth = firebaseApp ? getAuth(firebaseApp) : null;
const firestore = firebaseApp ? getFirestore(firebaseApp, process.env.FIREBASE_DATABASE_ID || "default") : null;
if (firestore) firestore.settings({ ignoreUndefinedProperties: true });
const app = express();
const allowedOrigins = new Set((process.env.WEB_ORIGIN ?? "http://localhost:3000,http://127.0.0.1:3000").split(",").map(value => value.trim()).filter(Boolean));
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)), credentials: true }));
app.use(express.json({ limit: "12kb" }));
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.get("/health", (_req, res) => res.json({ ok: true }));
const http = createServer(app);
const io = new Server(http, {
  cors: { origin: [...allowedOrigins], credentials: true }, maxHttpBufferSize: 100_000, connectTimeout: 20_000,
  allowRequest: (request, callback) => {
    const origin = request.headers.origin;
    callback(null, !origin || allowedOrigins.has(origin));
  },
});
io.use((socket, next) => {
  const token = socket.handshake.auth?.idToken;
  if (typeof token !== "string" || !firebaseAuth) { next(); return; }
  void firebaseAuth.verifyIdToken(token).then(async decoded => {
    socket.data.userId = decoded.uid;
    socket.data.userEmail = decoded.email ?? "";
    socket.data.userDisplayName = decoded.name ?? "Гравець";
    socket.data.emailVerified = decoded.email_verified === true;
    const profile = await syncFirebaseUser(decoded.uid, decoded.email, decoded.name);
    if (profile?.blocked === true) { next(new Error("Цей акаунт тимчасово заблоковано.")); return; }
    next();
  }).catch(error => { console.error("Firebase socket authentication failed", error); next(new Error("Не вдалося перевірити Firebase-сесію.")); });
});

app.get("/auth/me", async (req, res) => {
  try { res.json({ user: await currentUser(req), googleConfigured: Boolean(firebaseAuth && process.env.NEXT_PUBLIC_FIREBASE_API_KEY && process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN && process.env.NEXT_PUBLIC_FIREBASE_APP_ID) }); }
  catch { res.status(503).json({ error: "Не вдалося перевірити обліковий запис Firebase." }); }
});

app.post("/auth/consent", requireTrustedOrigin, async (req, res) => {
  try {
    const user = await currentUser(req);
    if (!user || !firestore) { res.status(401).json({ error: "Увійди, щоб зафіксувати згоду." }); return; }
    const version = process.env.PRIVACY_POLICY_VERSION ?? "1.1";
    if (req.body?.version !== version) { res.status(400).json({ error: "Версія політики змінилася. Онови сторінку та підтвердь згоду ще раз." }); return; }
    await firestore.collection("users").doc(user.id).set({ privacyConsent: { version, acceptedAt: FieldValue.serverTimestamp() } }, { merge: true });
    res.json({ ok: true, version });
  } catch { res.status(503).json({ error: "Не вдалося зберегти згоду." }); }
});

app.post("/auth/logout", requireTrustedOrigin, (_req, res) => res.json({ ok: true }));

app.post("/auth/admin/login", requireTrustedOrigin, async (req, res) => {
  const sessionSecret = process.env.ADMIN_SESSION_SECRET ?? "";
  const ownerUsername = (process.env.SUPER_ADMIN_USERNAME ?? "").trim();
  const ownerPasswordSalt = process.env.SUPER_ADMIN_PASSWORD_SALT ?? "";
  const ownerPasswordHash = process.env.SUPER_ADMIN_PASSWORD_HASH ?? "";
  if (!ownerUsername || !/^[0-9a-f]{32}$/.test(ownerPasswordSalt) || !/^[0-9a-f]{128}$/.test(ownerPasswordHash) || sessionSecret.length < 32) { res.status(503).json({ error: "Вхід супер-адміністратора ще не налаштовано на сервері." }); return; }
  const address = req.ip || "unknown";
  const attempt = adminLoginAttempts.get(address);
  if (attempt && attempt.expiresAt > Date.now() && attempt.count >= 10) { res.status(429).json({ error: "Забагато спроб. Спробуй пізніше." }); return; }
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  const usernameLower = username.toLowerCase();
  let role: "owner" | "manager" | null = null;
  try {
    if (safeEqual(usernameLower, ownerUsername.toLowerCase()) && verifyAdminPassword(password, `${ownerPasswordSalt}:${ownerPasswordHash}`)) {
      role = "owner";
    } else if (firestore && /^[a-z0-9_.-]{3,32}$/.test(usernameLower)) {
      const matches = await firestore.collection("adminAccounts").where("usernameLower", "==", usernameLower).limit(1).get();
      const manager = matches.docs[0];
      if (manager && verifyAdminPassword(password, String(manager.get("passwordHash") ?? ""))) role = "manager";
    }
  } catch (error) {
    console.error("Admin login failed", error);
    res.status(503).json({ error: "Не вдалося перевірити облікові дані адміністратора." });
    return;
  }
  if (!role) {
    const current = !attempt || attempt.expiresAt <= Date.now() ? { count: 0, expiresAt: Date.now() + 15 * 60_000 } : attempt;
    current.count++;
    adminLoginAttempts.set(address, current);
    res.status(401).json({ error: "Неправильний логін або пароль." });
    return;
  }
  adminLoginAttempts.delete(address);
  const expiry = Date.now() + 12 * 60 * 60_000;
  for (const [id, session] of activeAdminSessions) if (session.expiresAt <= Date.now()) activeAdminSessions.delete(id);
  const nonce = randomBytes(16).toString("hex");
  activeAdminSessions.set(nonce, { expiresAt: expiry, usernameLower, role });
  const payload = Buffer.from(`${username}|${role}|${expiry}|${nonce}`).toString("base64url");
  const signature = createHmac("sha256", sessionSecret).update(payload).digest("base64url");
  res.cookie("sho-admin-session", `${payload}.${signature}`, cookieOptions(12 * 60 * 60_000));
  res.json({ ok: true, username, role });
});

app.get("/auth/admin/me", requireTrustedOrigin, (req, res) => {
  const session = adminSession(req);
  if (!session) { res.status(401).json({ error: "Потрібно увійти." }); return; }
  res.json({ username: session.username, role: session.role });
});

app.get("/admin/access", requireTrustedOrigin, requireOwner, async (_req, res) => {
  if (!firestore) { res.status(503).json({ error: "Firebase Firestore не налаштований." }); return; }
  try {
    const snapshot = await firestore.collection("adminAccounts").orderBy("createdAt", "desc").limit(100).get();
    res.json(snapshot.docs.map(doc => ({ id: doc.id, username: doc.get("username"), role: "manager", createdAt: doc.get("createdAt")?.toDate?.()?.toISOString?.() ?? null })));
  } catch (error) { console.error("Admin access list failed", error); res.status(503).json({ error: "Не вдалося завантажити адміністраторів." }); }
});

app.post("/admin/access", requireTrustedOrigin, requireOwner, async (req, res) => {
  if (!firestore) { res.status(503).json({ error: "Firebase Firestore не налаштований." }); return; }
  const username = typeof req.body?.username === "string" ? req.body.username.trim() : "";
  const usernameLower = username.toLowerCase();
  const password = typeof req.body?.password === "string" ? req.body.password : "";
  if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(username) || password.length < 12 || password.length > 128) {
    res.status(400).json({ error: "Логін має містити 3–32 латинські літери, цифри або . _ -. Пароль — щонайменше 12 символів." }); return;
  }
  try {
    const existing = await firestore.collection("adminAccounts").where("usernameLower", "==", usernameLower).limit(1).get();
    if (!existing.empty || usernameLower === (process.env.SUPER_ADMIN_USERNAME ?? "").trim().toLowerCase()) { res.status(409).json({ error: "Цей логін уже зайнятий." }); return; }
    const id = randomUUID();
    await firestore.collection("adminAccounts").doc(id).set({ username, usernameLower, passwordHash: hashAdminPassword(password), role: "manager", createdAt: FieldValue.serverTimestamp() });
    res.status(201).json({ ok: true, id, username, role: "manager" });
  } catch (error) { console.error("Manager creation failed", error); res.status(503).json({ error: "Не вдалося створити менеджера." }); }
});

app.delete("/admin/access/:id", requireTrustedOrigin, requireOwner, async (req, res) => {
  if (!firestore) { res.status(503).json({ error: "Firebase Firestore не налаштований." }); return; }
  const id = String(req.params.id ?? "");
  try {
    const reference = firestore.collection("adminAccounts").doc(id);
    const manager = await reference.get();
    if (!manager.exists) { res.status(404).json({ error: "Менеджера не знайдено." }); return; }
    const usernameLower = String(manager.get("usernameLower") ?? "");
    await reference.delete();
    for (const [nonce, session] of activeAdminSessions) if (session.usernameLower === usernameLower) activeAdminSessions.delete(nonce);
    res.json({ ok: true });
  } catch (error) { console.error("Manager removal failed", error); res.status(503).json({ error: "Не вдалося відкликати доступ менеджера." }); }
});

app.post("/auth/admin/logout", requireTrustedOrigin, (req, res) => {
  const encoded = cookieValue(req.headers.cookie, "sho-admin-session").split(".")[0];
  try { const nonce = Buffer.from(encoded ?? "", "base64url").toString().split("|")[2]; if (nonce) activeAdminSessions.delete(nonce); } catch {}
  res.clearCookie("sho-admin-session", { path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production" });
  res.json({ ok: true });
});

app.get("/account/rooms", requireTrustedOrigin, requireUser, (req, res) => {
  const userId = (req as AuthenticatedRequest).user!.id;
  res.json([...rooms.values()].filter(room => room.ownerUserId === userId).map(room => ({ code: room.code, name: room.name, status: room.status, players: room.players.length, connected: room.players.filter(player => player.connected).length })));
});

app.patch("/account/profile", requireTrustedOrigin, requireUser, async (req, res) => {
  if (!firestore) { res.status(503).json({ error: "Firestore не налаштований." }); return; }
  const userId = (req as AuthenticatedRequest).user!.id;
  const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) : "";
  if (displayName.length < 2) { res.status(400).json({ error: "Ім’я має містити щонайменше 2 символи." }); return; }
  try {
    await firestore.collection("users").doc(userId).set({ displayName, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    res.json({ ok: true, displayName });
  } catch (error) { console.error("Account profile update failed", error); res.status(503).json({ error: "Не вдалося зберегти ім’я." }); }
});

app.get("/admin/users", requireTrustedOrigin, requireOwner, async (_req, res) => {
  if (!firestore) { res.status(503).json({ error: "Firestore не налаштований." }); return; }
  try {
    const snapshot = await firestore.collection("users").orderBy("updatedAt", "desc").limit(200).get();
    res.json(snapshot.docs.map(doc => {
      const data = doc.data();
      return { id: doc.id, email: data.email ?? "", displayName: data.displayName ?? "", blocked: data.blocked === true, blockReason: data.blockReason ?? "", createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? null, privacyConsent: data.privacyConsent?.version ?? null };
    }));
  } catch (error) { console.error("Admin users query failed", error); res.status(503).json({ error: "Не вдалося завантажити акаунти." }); }
});

app.get("/admin/reports", requireTrustedOrigin, requireOwner, async (_req, res) => {
  if (!firestore) { res.status(503).json({ error: "Firestore не налаштований." }); return; }
  try {
    const snapshot = await firestore.collection("moderationReports").orderBy("createdAt", "desc").limit(100).get();
    res.json(snapshot.docs.map(doc => ({ id: doc.id, ...doc.data(), createdAt: doc.get("createdAt")?.toDate?.()?.toISOString?.() ?? null })));
  } catch (error) { console.error("Moderation reports query failed", error); res.status(503).json({ error: "Не вдалося завантажити звіти." }); }
});

app.patch("/admin/users/:uid", requireTrustedOrigin, requireOwner, async (req, res) => {
  if (!firestore || !firebaseAuth) { res.status(503).json({ error: "Firebase не налаштований." }); return; }
  const uid = String(req.params.uid ?? "");
  const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim().slice(0, 60) : undefined;
  const blocked = typeof req.body?.blocked === "boolean" ? req.body.blocked : undefined;
  const blockReason = typeof req.body?.blockReason === "string" ? req.body.blockReason.trim().slice(0, 300) : undefined;
  if (!uid || (displayName === undefined && blocked === undefined)) { res.status(400).json({ error: "Немає змін для збереження." }); return; }
  try {
    const ref = firestore.collection("users").doc(uid); const snap = await ref.get();
    if (!snap.exists) { res.status(404).json({ error: "Акаунт не знайдено." }); return; }
    const changes: Record<string, unknown> = { updatedAt: FieldValue.serverTimestamp() };
    if (displayName !== undefined) changes.displayName = displayName;
    if (blocked !== undefined) { changes.blocked = blocked; changes.blockReason = blocked ? (blockReason || "Порушення правил спільноти") : FieldValue.delete(); changes.blockedAt = blocked ? FieldValue.serverTimestamp() : FieldValue.delete(); }
    await ref.set(changes, { merge: true });
    if (blocked) {
      await firebaseAuth.revokeRefreshTokens(uid);
      const sockets = await io.fetchSockets();
      for (const socket of sockets) if (socket.data.userId === uid) socket.disconnect(true);
    }
    res.json({ ok: true });
  } catch (error) { console.error("Admin user update failed", error); res.status(503).json({ error: "Не вдалося оновити акаунт." }); }
});

app.get("/admin/stats", requireTrustedOrigin, requireAdmin, async (_req, res) => {
  const snapshot = [...rooms.values()];
  const current = {
    activeRooms: snapshot.filter(room => room.status !== "finished").length,
    activeGames: snapshot.filter(room => room.status === "game").length,
    playersOnline: snapshot.reduce((sum, room) => sum + room.players.filter(player => player.connected).length, 0),
  };
  try {
    const totals = firestore ? {
      users: (await firestore.collection("users").count().get()).data().count,
      rooms: (await firestore.collection("rooms").count().get()).data().count,
      games: snapshot.filter(room => room.status === "game").length,
      finished: snapshot.filter(room => room.status === "finished").length,
      players: current.playersOnline,
    } : { users: 0, rooms: snapshot.length, games: snapshot.filter(room => room.status === "game").length, finished: snapshot.filter(room => room.status === "finished").length, players: current.playersOnline };
    res.json({ current, totals, storage: firestore ? "firestore" : "memory" });
  } catch (error) {
    console.error("Admin statistics query failed", error);
    res.status(503).json({ error: "Не вдалося прочитати статистику з бази даних." });
  }
});

app.get("/admin/rooms", requireTrustedOrigin, requireAdmin, (_req, res) => {
  res.json([...rooms.values()].map(room => ({ code: room.code, name: room.name, status: room.status, players: room.players.length, connected: room.players.filter(player => player.connected).length, createdAt: room.createdAt })));
});

app.post("/admin/rooms", requireTrustedOrigin, requireAdmin, async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60) : "";
  if (name.length < 2) { res.status(400).json({ error: "Назва кімнати має містити щонайменше 2 символи." }); return; }
  if (rooms.size >= 5000) { res.status(503).json({ error: "Досягнуто ліміту активних кімнат." }); return; }
  const code = makeRoomCode();
  const room = createRoom(code, name);
  rooms.set(code, room);
  await persist(room);
  res.status(201).json({ code, name, joinPath: `/${code}` });
});

app.use((error: unknown, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (res.headersSent) { next(error); return; }
  const status = typeof error === "object" && error !== null && "status" in error && typeof error.status === "number" ? error.status : 400;
  res.status(status).json({ error: status >= 500 ? "Не вдалося обробити запит." : "Запит має некоректний формат." });
});

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left); const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireTrustedOrigin(req: express.Request, res: express.Response, next: express.NextFunction) {
  const origin = req.get("origin");
  if (!origin || !allowedOrigins.has(origin)) { res.status(403).json({ error: "Запит із цього джерела заборонений." }); return; }
  next();
}
function roomLookupAllowed(address: string) {
  const now = Date.now(); const attempt = failedRoomLookups.get(address);
  if (attempt && attempt.expires > now && attempt.count >= 30) return false;
  if (!attempt || attempt.expires <= now) failedRoomLookups.set(address, { count: 1, expires: now + 60_000 });
  else attempt.count++;
  if (failedRoomLookups.size > 10_000) for (const [key, value] of failedRoomLookups) if (value.expires <= now) failedRoomLookups.delete(key);
  return true;
}

function makeRoomCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  do { code = Array.from({ length: 5 }, () => alphabet[randomInt(alphabet.length)]).join(""); } while (rooms.has(code));
  return code;
}

const activeAdminSessions = new Map<string, { expiresAt: number; usernameLower: string; role: "owner" | "manager" }>();
const adminLoginAttempts = new Map<string, { count: number; expiresAt: number }>();
const failedRoomLookups = new Map<string, { count: number; expires: number }>();
type AccountUser = { id: string; email: string; displayName: string };
type AuthenticatedRequest = express.Request & { user?: AccountUser };
function cookieValue(header: string | undefined, name: string) {
  const entry = header?.split(";").map(value => value.trim()).find(value => value.startsWith(`${name}=`));
  if (!entry) return "";
  try { return decodeURIComponent(entry.slice(name.length + 1)); } catch { return ""; }
}
function cookieOptions(maxAge: number) {
  return { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge };
}
function webOrigin() { return process.env.WEB_ORIGIN?.split(",")[0]?.trim() || "http://localhost:3000"; }
function bearerToken(req: express.Request) {
  const authorization = req.get("authorization") ?? "";
  return authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
}
async function currentUser(req: express.Request): Promise<AccountUser | null> {
  const token = bearerToken(req);
  if (!firebaseAuth || !token) return null;
  const decoded = await firebaseAuth.verifyIdToken(token);
  const profile = await syncFirebaseUser(decoded.uid, decoded.email, decoded.name);
  if (profile?.blocked === true) throw new Error("Цей акаунт тимчасово заблоковано.");
  return { id: decoded.uid, email: decoded.email ?? "", displayName: String(profile?.displayName ?? decoded.name ?? "Гравець") };
}
async function requireUser(req: express.Request, res: express.Response, next: express.NextFunction) {
  try {
    const user = await currentUser(req);
    if (!user) { res.status(firebaseAuth ? 401 : 503).json({ error: firebaseAuth ? "Увійди через Google." : "Firebase ще не налаштовано для ігрових акаунтів." }); return; }
    (req as AuthenticatedRequest).user = user;
    next();
  } catch { res.status(503).json({ error: "Не вдалося перевірити акаунт." }); }
}
type AdminRole = "owner" | "manager";
type AdminSession = { username: string; usernameLower: string; role: AdminRole };
function adminSession(req: express.Request): AdminSession | null {
  const secret = process.env.ADMIN_SESSION_SECRET ?? "";
  const token = cookieValue(req.headers.cookie, "sho-admin-session");
  const [payload, signature] = token.split(".");
  if (!secret || secret.length < 32 || !payload || !signature) return null;
  const expected = createHmac("sha256", secret).update(payload).digest("base64url");
  if (!safeEqual(signature, expected)) return null;
  try {
    const [username, role, expiryText, nonce] = Buffer.from(payload, "base64url").toString().split("|");
    const expiry = Number(expiryText);
    const record = activeAdminSessions.get(nonce ?? "");
    if (!username || (role !== "owner" && role !== "manager") || !Number.isSafeInteger(expiry) || expiry < Date.now() || !record || record.expiresAt !== expiry || record.usernameLower !== username.toLowerCase() || record.role !== role) return null;
    return { username, usernameLower: username.toLowerCase(), role };
  } catch { return null; }
}
function requireAdmin(req: express.Request, res: express.Response, next: express.NextFunction) {
  if (!adminSession(req)) { res.status(401).json({ error: "Увійди як адміністратор." }); return; }
  next();
}
function requireOwner(req: express.Request, res: express.Response, next: express.NextFunction) {
  const session = adminSession(req);
  if (!session) { res.status(401).json({ error: "Увійди як адміністратор." }); return; }
  if (session.role !== "owner") { res.status(403).json({ error: "Цю дію може виконати лише власник проєкту." }); return; }
  next();
}
function hashAdminPassword(password: string) {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
}
function verifyAdminPassword(password: string, stored: string) {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex || !/^[0-9a-f]{32}$/.test(saltHex) || !/^[0-9a-f]{128}$/.test(hashHex)) return false;
  const actual = scryptSync(password, Buffer.from(saltHex, "hex"), 64).toString("hex");
  return safeEqual(actual, hashHex);
}

function shuffle<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function publicRoom(room: Room): PublicRoom {
  return {
    code: room.code, name: room.name, status: room.status, phase: room.phase, hostId: room.hostId,
    players: room.players.map(({id,name,isHost,connected,isAlive,ready,avatar,accessory}) => ({id,name,isHost,connected,isAlive,ready,avatar,accessory})),
    presidentId: room.presidentId, chancellorId: room.chancellorId, proposedChancellorId: room.proposedChancellorId,
    previousPresidentId: room.previousPresidentId, lastChancellorId: room.lastChancellorId,
    electionTracker: room.electionTracker, electionCount: room.electionCount,
    liberalPolicies: room.liberalPolicies, fascistPolicies: room.fascistPolicies,
    drawPileCount: room.drawPile.length, discardPileCount: room.discardPile.length,
    discardTop: room.discardPile.at(-1), lastPolicy: room.lastPolicy, pendingPower: room.pendingPower,
    votesCast: Object.keys(room.electionVotes).length, lastElectionVotes: room.lastElectionVotes,
    winner: room.winner, winReason: room.winReason, message: room.message,
  };
}

function emitRoom(room: Room) {
  io.to(room.code).emit("room:update", publicRoom(room));
  void persist(room);
}

async function persist(room: Room) {
  if (!firestore) return;
  try {
    await firestore.collection("rooms").doc(room.code).set({ code: room.code, name: room.name, ownerUserId: room.ownerUserId ?? null, status: room.status, state: room, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  } catch (error) {
    console.error("Room persistence failed", error);
  }
}

async function syncFirebaseUser(uid: string, email?: string, displayName?: string): Promise<Record<string, unknown> | undefined> {
  if (!firestore) return;
  const ref = firestore.collection("users").doc(uid);
  const existing = await ref.get();
  const data = existing.data() ?? {};
  await ref.set({ email: email ?? "", displayName: data.displayName ?? String(displayName ?? "Гравець").slice(0, 80), createdAt: data.createdAt ?? FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() }, { merge: true });
  return data;
}

function fail(socketId: string, message: string) {
  io.to(socketId).emit("room:error", { message });
}

function getRoom(socketId: string, code: string): Room | undefined {
  const normalized = String(code ?? "").trim();
  const room = rooms.get(normalized) ?? rooms.get(normalized.toUpperCase());
  if (!room || !room.players.some(player => player.socketId === socketId)) {
    fail(socketId, "Кімнату не знайдено або ви не приєднані до неї.");
    return;
  }
  return room;
}

function activePlayers(room: Room) {
  return room.players.filter(player => player.isAlive && player.connected);
}

function roleCounts(playerCount: number) {
  const fascists = playerCount <= 6 ? 1 : playerCount <= 8 ? 2 : playerCount <= 10 ? 3 : Math.ceil(playerCount / 2) - 2;
  return { liberals: playerCount - fascists - 1, fascists };
}

function privateRoleCard(room: Room, player: Player): PrivateRoleCard {
  const role = player.role ?? "liberal";
  let known: Player[] = [];
  if (role === "fascist") known = room.players.filter(other => other.id !== player.id && other.role !== "liberal");
  if (role === "hitler" && room.players.length <= 6) known = room.players.filter(other => other.role === "fascist");
  return {
    role,
    party: role === "liberal" ? "liberal" : "fascist",
    knownPlayers: known.map(other => ({ id: other.id, name: other.name, role: other.role ?? "liberal" })),
  };
}

function sendPrivateState(room: Room, player: Player) {
  const socketId = player.socketId;
  if (player.role) io.to(socketId).emit("game:role", privateRoleCard(room, player));
  if (room.phase === "president-discard" && room.presidentId === player.id && room.presidentHand)
    io.to(socketId).emit("legislation:president-hand", { cards: room.presidentHand });
  if (room.phase === "chancellor-discard" && room.chancellorId === player.id && room.chancellorHand)
    io.to(socketId).emit("legislation:chancellor-hand", { cards: room.chancellorHand, vetoAvailable: room.fascistPolicies >= 5 });
  if (room.phase === "veto-response" && room.presidentId === player.id)
    io.to(socketId).emit("legislation:veto-request", { chancellorName: room.players.find(other => other.id === room.chancellorId)?.name });
  const membership = room.membershipCards[player.id];
  if (membership) io.to(socketId).emit("game:membership-card", membership);
  if (room.policyPeek && room.presidentId === player.id) io.to(socketId).emit("game:policy-peek", { cards: room.policyPeek });
}

function roleEnvelope(room: Room) {
  for (const player of room.players) if (player.connected) io.to(player.socketId).emit("game:role", privateRoleCard(room, player));
}

function setNextPresident(room: Room, fromId = room.presidentId) {
  const alive = room.players.filter(player => player.isAlive);
  if (alive.length === 0) return;
  const origin = room.resumePresidentId ?? fromId;
  const originIndex = Math.max(-1, room.players.findIndex(player => player.id === origin));
  const ordered = [...alive].sort((a, b) => room.players.indexOf(a) - room.players.indexOf(b));
  room.previousPresidentId = origin;
  room.presidentId = ordered.find(player => room.players.indexOf(player) > originIndex)?.id ?? ordered[0].id;
  room.resumePresidentId = undefined;
  room.proposedChancellorId = undefined;
  room.chancellorId = undefined;
  room.electionVotes = {};
  room.lastElectionVotes = undefined;
  room.pendingPower = undefined;
  room.presidentHand = undefined;
  room.chancellorHand = undefined;
  room.policyPeek = undefined;
  room.phase = "nomination";
  room.message = "Наступний президент має висунути канцлера.";
}

function reshuffleIfNeeded(room: Room, minimumCards: number) {
  if (room.drawPile.length >= minimumCards) return;
  room.drawPile = shuffle([...room.drawPile, ...room.discardPile]);
  room.discardPile = [];
}

function finishGame(room: Room, winner: Party, reason: string) {
  room.status = "finished";
  room.phase = "finished";
  room.winner = winner;
  room.winReason = reason;
  room.pendingPower = undefined;
  room.message = reason;
}

function policyPower(room: Room, enactedIndex: number): PresidentialPower | undefined {
  if (enactedIndex >= 6) return;
  const playerCount = room.players.length;
  if (playerCount <= 6) {
    if (enactedIndex === 3) return "policy-peek";
    if (enactedIndex === 4 || enactedIndex === 5) return "execute";
  } else if (playerCount <= 8) {
    if (enactedIndex === 2) return "investigate";
    if (enactedIndex === 3) return "special-election";
    if (enactedIndex === 4 || enactedIndex === 5) return "execute";
  } else {
    if (enactedIndex === 1 || enactedIndex === 2) return "investigate";
    if (enactedIndex === 3) return "special-election";
    if (enactedIndex === 4 || enactedIndex === 5) return "execute";
  }
  return;
}

function completePolicy(room: Room, policy: Policy, activatePower = true) {
  room.lastPolicy = policy;
  room.electionTracker = 0;
  if (policy === "liberal") room.liberalPolicies++;
  else room.fascistPolicies++;
  room.message = policy === "liberal" ? "Прийнято ліберальний закон." : "Прийнято фашистський закон.";
  if (room.liberalPolicies >= 5) {
    finishGame(room, "liberal", "Прийнято п’ятий ліберальний закон.");
    return;
  }
  if (room.fascistPolicies >= 6) {
    finishGame(room, "fascist", "Прийнято шостий фашистський закон.");
    return;
  }
  const power = policy === "fascist" && activatePower ? policyPower(room, room.fascistPolicies) : undefined;
  if (!power) {
    setNextPresident(room);
    return;
  }
  room.pendingPower = power;
  room.phase = `power-${power}` as GamePhase;
  if (power === "policy-peek") {
    reshuffleIfNeeded(room, 3);
    room.policyPeek = room.drawPile.slice(-3).reverse();
    const president = room.players.find(player => player.id === room.presidentId);
    if (president?.connected) io.to(president.socketId).emit("game:policy-peek", { cards: room.policyPeek });
  }
  room.message = power === "investigate" ? "Президент має перевірити лояльність гравця."
    : power === "special-election" ? "Президент має обрати позачергового кандидата."
      : power === "execute" ? "Президент має обрати гравця для страти."
        : "Президент переглядає три верхні карти колоди.";
}

function failElection(room: Room) {
  room.lastElectionVotes = Object.entries(room.electionVotes).map(([playerId, choice]) => ({ playerId, choice }));
  room.electionTracker++;
  room.electionCount++;
  room.message = "Уряд не отримав більшості голосів.";
  const president = room.presidentId;
  if (room.electionTracker >= 3) {
    room.electionTracker = 0;
    reshuffleIfNeeded(room, 1);
    const chaosPolicy = room.drawPile.pop();
    if (chaosPolicy) {
      completePolicy(room, chaosPolicy, false);
      return;
    }
  }
  setNextPresident(room, president);
}

function enterLegislativeSession(room: Room) {
  reshuffleIfNeeded(room, 3);
  if (room.drawPile.length < 3) {
    failElection(room);
    return;
  }
  room.presidentHand = room.drawPile.splice(-3, 3);
  room.phase = "president-discard";
  room.message = "Президент таємно обирає одну карту для скидання.";
  const president = room.players.find(player => player.id === room.presidentId);
  if (president?.connected) io.to(president.socketId).emit("legislation:president-hand", { cards: room.presidentHand });
}

function closeVetoRequest(room: Room, accepted: boolean) {
  if (accepted) {
    room.discardPile.push(...(room.chancellorHand ?? []));
    room.electionTracker++;
    room.message = "Президент погодив вето. Жоден закон не прийнято.";
    const origin = room.presidentId;
    room.chancellorHand = undefined;
    room.chancellorId = undefined;
    room.proposedChancellorId = undefined;
    if (room.electionTracker >= 3) {
      room.electionTracker = 0;
      reshuffleIfNeeded(room, 1);
      const chaosPolicy = room.drawPile.pop();
      if (chaosPolicy) completePolicy(room, chaosPolicy, false);
      if (chaosPolicy) return;
    }
    setNextPresident(room, origin);
  } else {
    room.phase = "chancellor-discard";
    room.message = "Президент відхилив вето. Канцлер має прийняти один закон.";
    const chancellor = room.players.find(player => player.id === room.chancellorId);
    if (chancellor?.connected) io.to(chancellor.socketId).emit("legislation:chancellor-hand", { cards: room.chancellorHand, vetoAvailable: false });
  }
}

function eligibleChancellors(room: Room) {
  const alive = room.players.filter(player => player.isAlive && player.connected);
  return alive.filter(player => {
    if (player.id === room.presidentId || player.id === room.lastChancellorId) return false;
    if (alive.length > 5 && player.id === room.previousPresidentId) return false;
    return true;
  });
}

function createRoom(code: string, name: string, player?: Player, ownerUserId?: string): Room {
  return {
    code, name, ownerUserId, createdAt: new Date().toISOString(), hostId: player?.id ?? randomUUID(), status: "lobby", phase: "lobby", players: player ? [player] : [], electionVotes: {},
    electionTracker: 0, electionCount: 0, liberalPolicies: 0, fascistPolicies: 0,
    drawPile: [], discardPile: [], investigatedPlayerIds: [], membershipCards: {},
  };
}

function startGame(room: Room) {
  const online = room.players.filter(player => player.connected);
  if (online.length < MIN_PLAYERS) return false;
  room.players = online;
  const { liberals, fascists } = roleCounts(room.players.length);
  const roles: Role[] = [...Array(liberals).fill("liberal"), ...Array(fascists).fill("fascist"), "hitler"];
  shuffle(roles).forEach((role, index) => { room.players[index].role = role; room.players[index].isAlive = true; });
  room.status = "game";
  room.electionTracker = 0;
  room.electionCount = 0;
  room.liberalPolicies = 0;
  room.fascistPolicies = 0;
  room.drawPile = shuffle([...Array(11).fill("liberal"), ...Array(6).fill("fascist")] as Policy[]);
  room.discardPile = [];
  room.investigatedPlayerIds = [];
  room.membershipCards = {};
  room.presidentId = room.players[0].id;
  room.phase = "nomination";
  room.message = "Ролі роздано. Президент може висунути канцлера.";
  roleEnvelope(room);
  return true;
}

io.on("connection", socket => {
  const eventWindow = { started: Date.now(), count: 0 };
  let createdRoom = false;
  socket.use((packet, next) => {
    if (Date.now() - eventWindow.started > 10_000) { eventWindow.started = Date.now(); eventWindow.count = 0; }
    if (++eventWindow.count > 100) { next(new Error("Too many events")); return; }
    if (!packet[1] || typeof packet[1] !== "object" || Array.isArray(packet[1])) { next(new Error("Invalid event payload")); return; }
    next();
  });

  socket.on("room:create", async ({ name, roomName, avatar, accessory }) => {
    if (typeof socket.data.userId !== "string") { fail(socket.id, "Увійди через Google, щоб створювати кімнати."); return; }
    if (socket.data.emailVerified !== true) { fail(socket.id, "Підтвердь адресу електронної пошти, щоб створювати кімнати."); return; }
    const profile = firestore ? await firestore.collection("users").doc(socket.data.userId).get() : null;
    if (!profile?.get("privacyConsent.version")) { fail(socket.id, "Підтвердь політику конфіденційності в налаштуваннях акаунта."); return; }
    if (createdRoom || rooms.size >= 5000) { fail(socket.id, "Зараз не можна створити ще одну кімнату."); return; }
    createdRoom = true;
    const safeName = String(name ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 24);
    if (safeName.length < 2) { fail(socket.id, "Введи ім’я (щонайменше два символи)."); return; }
    const safeRoomName = String(roomName ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 60);
    if (safeRoomName.length < 2) { fail(socket.id, "Назва кімнати має містити щонайменше два символи."); return; }
    const id = randomUUID();
    const code = makeRoomCode();
    const player: Player = { id, name: safeName, isHost: true, connected: true, isAlive: true, ready: false, avatar: safeChoice(avatar, AVATARS, "detective"), accessory: safeChoice(accessory, ACCESSORIES, "none"), socketId: socket.id, sessionToken: randomBytes(32).toString("base64url"), userId: socket.data.userId };
    const room = createRoom(code, safeRoomName, player, socket.data.userId);
    rooms.set(code, room);
    socket.join(code);
    socket.emit("room:joined", { playerId: id, playerToken: player.sessionToken });
    socket.emit("room:created", { code, name: room.name });
    emitRoom(room);
  });

  socket.on("room:join", ({ code, name, playerId, playerToken, avatar, accessory }) => {
    const roomCode = String(code ?? "").trim();
    const room = rooms.get(roomCode) ?? rooms.get(roomCode.toUpperCase());
    const safeName = String(name ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 24);
    if (!room) { fail(socket.id, roomLookupAllowed(socket.handshake.address) ? "Кімнату з таким кодом не знайдено." : "Забагато невдалих спроб. Спробуй за хвилину."); return; }
    if (safeName.length < 2) { fail(socket.id, "Введи ім’я (щонайменше два символи)."); return; }
    let player = room.players.find(candidate => candidate.id === playerId);
    if (player && (!player.sessionToken || !safeEqual(String(playerToken ?? ""), player.sessionToken))) { fail(socket.id, "Не вдалося відновити захищену сесію гравця."); return; }
    if (player) { player.socketId = socket.id; player.connected = true; player.name = safeName; player.avatar = safeChoice(avatar, AVATARS, player.avatar || "detective"); player.accessory = safeChoice(accessory, ACCESSORIES, player.accessory || "none"); }
    else {
      if (room.status !== "lobby") { fail(socket.id, "Гра вже почалася. До неї можна повернутися лише з цієї вкладки."); return; }
      if (room.players.length === 0 || !room.players.some(candidate => candidate.id === room.hostId)) { fail(socket.id, "Організатор ще не відкрив цю кімнату. Попроси його створити нову й надіслати код."); return; }
      player = { id: randomUUID(), name: safeName, isHost: false, connected: true, isAlive: true, ready: false, avatar: safeChoice(avatar, AVATARS, "detective"), accessory: safeChoice(accessory, ACCESSORIES, "none"), socketId: socket.id, sessionToken: randomBytes(32).toString("base64url"), userId: socket.data.userId };
      room.players.push(player);
    }
    socket.join(room.code);
    socket.emit("room:joined", { playerId: player.id, playerToken: player.sessionToken });
    sendPrivateState(room, player);
    emitRoom(room);
  });

  socket.on("player:ready", ({ code, ready }) => {
    const room = getRoom(socket.id, code);
    if (!room || room.status !== "lobby" || typeof ready !== "boolean") return;
    const player = room.players.find(candidate => candidate.socketId === socket.id);
    if (!player) return;
    player.ready = ready;
    emitRoom(room);
  });

  socket.on("player:customize", ({ code, name, avatar, accessory }) => {
    const room = getRoom(socket.id, code);
    if (!room || room.status !== "lobby") return;
    const player = room.players.find(candidate => candidate.socketId === socket.id);
    if (!player) return;
    const safeName = typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 24) : player.name;
    if (safeName.length >= 2) player.name = safeName;
    player.avatar = safeChoice(avatar, AVATARS, player.avatar);
    player.accessory = safeChoice(accessory, ACCESSORIES, player.accessory);
    emitRoom(room);
  });

  socket.on("chat:send", async ({ code, text }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const player = room.players.find(candidate => candidate.socketId === socket.id);
    const message = typeof text === "string" ? text.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 500) : "";
    if (!player || !message) return;
    if (player.chatMuted) { socket.emit("chat:warning", { message: "Чат для цієї сесії вимкнено через повторні порушення." }); return; }
    const abusive = /\b(fuck|shit|bitch|asshole|idiot|дурень|ідіот|сука|бля|хуй|пизд|мудак|дебіл)\w*/iu.test(message);
    if (abusive) {
      let count = (chatWarningsByPlayer.get(player.id) ?? 0) + 1;
      chatWarningsByPlayer.set(player.id, count);
      if (player.userId && firestore) {
        try { count = await firestore.runTransaction(async transaction => { const ref = firestore!.collection("users").doc(player!.userId!); const snap = await transaction.get(ref); const next = Number(snap.get("moderation.warningCount") ?? 0) + 1; transaction.set(ref, { moderation: { warningCount: next, lastWarningAt: FieldValue.serverTimestamp() } }, { merge: true }); return next; }); } catch (error) { console.error("Could not update moderation warning count", error); }
      }
      const report = { playerId: player.id, playerName: player.name, userId: player.userId ?? null, roomCode: room.code, kind: "text-abuse", text: message, warning: count, createdAt: FieldValue.serverTimestamp() };
      if (firestore) void firestore.collection("moderationReports").add(report).then(async () => {
        const apiKey = process.env.RESEND_API_KEY; const recipient = process.env.ADMIN_ALERT_EMAIL; const sender = process.env.RESEND_FROM_EMAIL;
        if (apiKey && recipient && sender) await fetch("https://api.resend.com/emails", { method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ from: sender, to: [recipient], subject: `Модерація: повідомлення в кімнаті ${room.code}`, text: `Гравець ${player.name} отримав попередження №${count}. Кімната ${room.code}. Повідомлення: ${message}` }) });
      }).catch(error => console.error("Could not persist moderation report", error));
      if (count >= 3) {
        player.chatMuted = true;
        if (player.userId && firebaseAuth) {
          if (firestore) void firestore.collection("users").doc(player.userId).set({ blocked: true, blockReason: "Повторні порушення правил текстового чату", blockedAt: FieldValue.serverTimestamp() }, { merge: true });
          void firebaseAuth.revokeRefreshTokens(player.userId).catch(() => undefined);
        }
        socket.emit("chat:warning", { message: player.userId ? "Три попередження. Акаунт заблоковано за повторні порушення." : "Три попередження. Твою сесію чату завершено." });
        setTimeout(() => socket.disconnect(true), 250);
      } else socket.emit("chat:warning", { message: `Повідомлення приховано: неприпустима лексика. Попередження ${count}/3.` });
      return;
    }
    io.to(room.code).emit("chat:message", { id: randomUUID(), playerId: player.id, playerName: player.name, text: message, createdAt: new Date().toISOString() });
  });

  socket.on("game:start", ({ code }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    if (room.hostId !== room.players.find(player => player.socketId === socket.id)?.id) { fail(socket.id, "Почати гру може лише організатор."); return; }
    if (room.status !== "lobby") { fail(socket.id, "Гра вже почалася."); return; }
    const onlinePlayers = room.players.filter(player => player.connected);
    if (onlinePlayers.some(player => !player.ready)) { fail(socket.id, "Почати можна, коли всі гравці натиснуть «Готовий»."); return; }
    if (!startGame(room)) { fail(socket.id, `Для початку потрібні щонайменше ${MIN_PLAYERS} гравців онлайн.`); return; }
    emitRoom(room);
  });

  socket.on("election:nominate", ({ code, chancellorId }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const president = room.players.find(player => player.socketId === socket.id);
    if (room.phase !== "nomination" || president?.id !== room.presidentId) { fail(socket.id, "Зараз президент не може висунути кандидата."); return; }
    if (!eligibleChancellors(room).some(player => player.id === chancellorId)) { fail(socket.id, "Цей гравець не може бути канцлером у цьому раунді."); return; }
    room.proposedChancellorId = chancellorId;
    room.electionVotes = {};
    room.lastElectionVotes = undefined;
    room.phase = "election";
    room.message = "Усі гравці голосують за запропонований уряд.";
    emitRoom(room);
  });

  socket.on("election:vote", ({ code, choice }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const player = room.players.find(candidate => candidate.socketId === socket.id);
    if (room.phase !== "election" || !room.proposedChancellorId || !player?.isAlive || !player.connected || typeof choice !== "boolean") { fail(socket.id, "Зараз голосування недоступне."); return; }
    if (room.electionVotes[player.id] !== undefined) return;
    room.electionVotes[player.id] = choice;
    const voters = activePlayers(room);
    if (voters.every(voter => room.electionVotes[voter.id] !== undefined)) {
      const votes = Object.entries(room.electionVotes).map(([playerId, vote]) => ({ playerId, choice: vote }));
      const yesCount = votes.filter(vote => vote.choice).length;
      const passed = yesCount > voters.length / 2;
      room.lastElectionVotes = votes;
      room.electionCount++;
      if (!passed) {
        io.to(room.code).emit("election:result", { passed, votes });
        failElection(room);
      } else {
        room.electionTracker = 0;
        room.chancellorId = room.proposedChancellorId;
        room.lastChancellorId = room.chancellorId;
        const chancellor = room.players.find(candidate => candidate.id === room.chancellorId);
        io.to(room.code).emit("election:result", { passed, votes });
        if (room.fascistPolicies >= 3 && chancellor?.role === "hitler") {
          finishGame(room, "fascist", "Гітлера обрано канцлером після трьох фашистських законів.");
        } else enterLegislativeSession(room);
      }
    }
    emitRoom(room);
  });

  socket.on("legislation:president-discard", ({ code, index }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const president = room.players.find(player => player.socketId === socket.id);
    if (room.phase !== "president-discard" || president?.id !== room.presidentId || !room.presidentHand || !Number.isInteger(index) || index < 0 || index > 2) { fail(socket.id, "Цю карту зараз не можна скинути."); return; }
    const hand = [...room.presidentHand];
    const discarded = hand.splice(index, 1)[0];
    room.discardPile.push(discarded);
    room.chancellorHand = hand;
    room.presidentHand = undefined;
    room.phase = "chancellor-discard";
    room.message = "Канцлер обирає закон для уряду.";
    const chancellor = room.players.find(player => player.id === room.chancellorId);
    if (chancellor?.connected) io.to(chancellor.socketId).emit("legislation:chancellor-hand", { cards: hand, vetoAvailable: room.fascistPolicies >= 5 });
    emitRoom(room);
  });

  socket.on("legislation:chancellor-enact", ({ code, index }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const chancellor = room.players.find(player => player.socketId === socket.id);
    if (room.phase !== "chancellor-discard" || chancellor?.id !== room.chancellorId || !room.chancellorHand || !Number.isInteger(index) || index < 0 || index > 1) { fail(socket.id, "Цей закон зараз не можна прийняти."); return; }
    const hand = [...room.chancellorHand];
    const enacted = hand.splice(index, 1)[0];
    room.discardPile.push(...hand);
    room.chancellorHand = undefined;
    completePolicy(room, enacted);
    emitRoom(room);
  });

  socket.on("legislation:veto", ({ code, choice }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const player = room.players.find(candidate => candidate.socketId === socket.id);
    if (room.phase === "chancellor-discard" && player?.id === room.chancellorId && room.fascistPolicies >= 5 && choice === "request") {
      room.phase = "veto-response";
      room.message = "Канцлер просить скасувати законодавчу сесію.";
      const president = room.players.find(candidate => candidate.id === room.presidentId);
      if (president?.connected) io.to(president.socketId).emit("legislation:veto-request", { chancellorName: player?.name });
      emitRoom(room);
      return;
    }
    if (room.phase === "veto-response" && player?.id === room.presidentId && (choice === "accept" || choice === "deny")) {
      closeVetoRequest(room, choice === "accept");
      emitRoom(room);
      return;
    }
    fail(socket.id, "Право вето ще відкриється після п’яти фашистських законів.");
  });

  socket.on("power:select", ({ code, targetId }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const president = room.players.find(player => player.socketId === socket.id);
    if (!president || president.id !== room.presidentId) { fail(socket.id, "Цю дію може виконати лише президент."); return; }
    const target = room.players.find(player => player.id === targetId && player.isAlive);
    if (!target) { fail(socket.id, "Гравця не знайдено або він уже вибув."); return; }
    if (room.phase === "power-investigate" && room.pendingPower === "investigate") {
      if (target.id === president.id || room.investigatedPlayerIds.includes(target.id)) { fail(socket.id, "Обери іншого гравця для перевірки."); return; }
      room.investigatedPlayerIds.push(target.id);
      const party: Party = target.role === "liberal" ? "liberal" : "fascist";
      const card: PrivateMembershipCard = { targetId: target.id, targetName: target.name, party, notHitler: target.role !== "hitler" };
      room.membershipCards[president.id] = card;
      io.to(socket.id).emit("game:membership-card", card);
      room.message = "Президент перевірив партійну належність гравця.";
      setNextPresident(room);
    } else if (room.phase === "power-special-election" && room.pendingPower === "special-election") {
      if (target.id === president.id) { fail(socket.id, "Позачерговим президентом має стати інший гравець."); return; }
      room.resumePresidentId = room.presidentId;
      room.presidentId = target.id;
      room.phase = "nomination";
      room.pendingPower = undefined;
      room.message = `${target.name} веде позачергові вибори президента.`;
    } else if (room.phase === "power-execute" && room.pendingPower === "execute") {
      if (target.id === president.id) { fail(socket.id, "Президент не може обрати себе для страти."); return; }
      target.isAlive = false;
      room.message = `${target.name} вибув з гри.`;
      if (target.role === "hitler") finishGame(room, "liberal", "Гітлера страчено.");
      else setNextPresident(room);
    } else { fail(socket.id, "Зараз немає президентського повноваження для цієї дії."); return; }
    emitRoom(room);
  });

  socket.on("power:continue", ({ code }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const player = room.players.find(candidate => candidate.socketId === socket.id);
    if ((room.phase !== "power-continue" && room.phase !== "power-policy-peek") || player?.id !== room.presidentId) { fail(socket.id, "Зараз не можна продовжити раунд."); return; }
    setNextPresident(room);
    emitRoom(room);
  });

  socket.on("room:leave", ({ code }) => {
    const room = getRoom(socket.id, code);
    if (!room) return;
    const index = room.players.findIndex(player => player.socketId === socket.id);
    if (index < 0) return;
    if (room.status === "game") { fail(socket.id, "Після початку гри закрий вкладку, щоб мати змогу повернутися."); return; }
    const [leaving] = room.players.splice(index, 1);
    socket.leave(room.code);
    if (room.players.length === 0) {
      rooms.delete(room.code);
      if (firestore) void firestore.collection("rooms").doc(room.code).delete();
      return;
    }
    if (room.hostId === leaving.id) {
      const next = room.players.find(player => player.connected);
      if (next) { room.hostId = next.id; room.players.forEach(player => player.isHost = player.id === next.id); }
    }
    emitRoom(room);
  });

  socket.on("disconnect", () => {
    for (const room of rooms.values()) {
      const player = room.players.find(candidate => candidate.socketId === socket.id);
      if (!player) continue;
      player.connected = false;
      if (room.status === "lobby" && room.hostId === player.id) {
        const next = room.players.find(candidate => candidate.connected);
        if (next) { room.hostId = next.id; room.players.forEach(candidate => candidate.isHost = candidate.id === next.id); }
      }
      emitRoom(room);
    }
  });
});

async function initializeFirebase() {
  if (!firestore) return;
  const saved = await firestore.collection("rooms").get();
  for (const document of saved.docs) {
    const room = document.get("state") as Room | undefined;
    if (!room?.code || !Array.isArray(room.players)) continue;
    room.players.forEach(player => { player.connected = false; player.socketId = ""; });
    rooms.set(room.code, room);
  }
}
const port = Number(process.env.PORT ?? 4000);
void initializeFirebase().then(() => {
  http.listen(port, () => console.log(`Secret Hitler server listening on ${port}`));
}).catch(error => {
  console.error("Firebase initialization failed; server was not started.", error);
  process.exitCode = 1;
});
