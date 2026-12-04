"use client";

import { useCallback, useEffect, useState } from "react";
import { getRedirectResult, GoogleAuthProvider, signInWithPopup, signInWithRedirect, type User } from "@firebase/auth";
import { firebaseAuth } from "@/lib/firebase";

type Stats = { current: { activeRooms: number; activeGames: number; playersOnline: number }; totals: { users: number; rooms: number; games: number; finished: number; players: number }; storage: string };
type RoomRow = { code: string; name: string; status: string; players: number; connected: number; createdAt: string };
type UserRow = { id: string; email: string; displayName: string; blocked: boolean; blockReason: string; privacyConsent: string | null; createdAt: string | null };
type ReportRow = { id: string; playerName?: string; roomCode?: string; kind?: string; text?: string; warning?: number; createdAt?: string | null };
const apiBase = process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_SOCKET_URL ?? `${typeof window !== "undefined" ? window.location.protocol : "http:"}//${typeof window !== "undefined" ? window.location.hostname : "localhost"}:4000`;

export default function AdminPage() {
  const [authorized, setAuthorized] = useState(false); const [adminEmail, setAdminEmail] = useState("");
  const [name, setName] = useState(""); const [stats, setStats] = useState<Stats | null>(null); const [rooms, setRooms] = useState<RoomRow[]>([]);
  const [message, setMessage] = useState(""); const [createdLink, setCreatedLink] = useState(""); const [busy, setBusy] = useState(false);
  const [users, setUsers] = useState<UserRow[]>([]); const [editing, setEditing] = useState(""); const [editName, setEditName] = useState(""); const [blockReason, setBlockReason] = useState("");
  const [reports, setReports] = useState<ReportRow[]>([]);
  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    const response = await fetch(`${apiBase}${path}`, { ...init, credentials: "include", headers: { "Content-Type": "application/json", ...init.headers } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? "Не вдалося виконати запит.");
    return data;
  }, []);
  const refresh = useCallback(async () => {
    const [nextStats, nextRooms, nextUsers, nextReports] = await Promise.all([request("/admin/stats"), request("/admin/rooms"), request("/admin/users"), request("/admin/reports")]);
    setStats(nextStats); setRooms(nextRooms); setUsers(nextUsers); setReports(nextReports);
  }, [request]);
  const completeGoogleLogin = useCallback(async (user: User) => {
    const idToken = await user.getIdToken(true);
    const data = await request("/auth/admin/login", { method: "POST", headers: { Authorization: `Bearer ${idToken}` } });
    setAdminEmail(data.email); setAuthorized(true); await refresh();
  }, [request, refresh]);
  useEffect(() => {
    let alive = true;
    if (firebaseAuth) void getRedirectResult(firebaseAuth).then(result => {
      if (alive && result) return completeGoogleLogin(result.user);
    }).catch(error => {
      if (alive) { setAuthorized(false); setMessage(error instanceof Error ? error.message : "Не вдалося завершити вхід через Google."); }
    }).finally(() => { if (alive) setBusy(false); });
    request("/auth/admin/me").then(data => { if (alive) { setAdminEmail(data.email ?? ""); setAuthorized(true); void refresh().catch(error => alive && setMessage(error.message)); } }).catch(() => { if (alive) setAuthorized(false); });
    return () => { alive = false; };
  }, [request, refresh, completeGoogleLogin]);
  const login = async () => {
    setBusy(true); setMessage("");
    try {
      if (!firebaseAuth) throw new Error("Firebase ще не налаштований.");
      const provider = new GoogleAuthProvider(); provider.setCustomParameters({ prompt: "select_account" });
      try {
        const result = await signInWithPopup(firebaseAuth, provider);
        await completeGoogleLogin(result.user);
      } catch (error) {
        const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
        if (["auth/internal-error", "auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(code)) {
          setMessage("Відкриваю Google-вхід через перенаправлення…");
          await signInWithRedirect(firebaseAuth, provider);
          return;
        }
        throw error;
      }
    } catch (error) { setAuthorized(false); setMessage(error instanceof Error ? error.message : "Не вдалося увійти."); }
    finally { setBusy(false); }
  };
  const createRoom = async (event: React.FormEvent) => { event.preventDefault(); setBusy(true); setMessage(""); try { const result = await request("/admin/rooms", { method: "POST", body: JSON.stringify({ name }) }); const link = `${window.location.origin}${result.joinPath}`; setCreatedLink(link); setName(""); await refresh(); } catch (error) { setMessage(error instanceof Error ? error.message : "Не вдалося створити кімнату."); } finally { setBusy(false); } };
  const logout = async () => { try { await request("/auth/admin/logout", { method: "POST" }); } finally { setAuthorized(false); setAdminEmail(""); setStats(null); setRooms([]); } };
  const copy = async () => { if (!createdLink) return; try { await navigator.clipboard.writeText(createdLink); setMessage("Посилання скопійовано."); } catch { setMessage(createdLink); } };
  const updateUser = async (user: UserRow, changes: Record<string, unknown>) => { setBusy(true); setMessage(""); try { await request(`/admin/users/${encodeURIComponent(user.id)}`, { method: "PATCH", body: JSON.stringify(changes) }); await refresh(); setEditing(""); setMessage("Дані акаунта оновлено."); } catch (error) { setMessage(error instanceof Error ? error.message : "Не вдалося оновити акаунт."); } finally { setBusy(false); } };
  return <main className="min-h-screen w-full bg-[#100e0d] px-4 py-8 text-[#f3eee7] sm:px-8 lg:px-12">
    <header className="mb-10 flex items-center justify-between border-b border-[#493b36] pb-5"><a href="/" className="text-xl font-black tracking-[.12em]">SECRET HITLER <span className="font-normal text-[#b52830]">/ АДМІН</span></a>{authorized&&<div className="flex items-center gap-4"><span className="text-sm text-[#b2a79b]">{adminEmail}</span><button onClick={()=>void logout()} className="border border-[#5a4942] px-4 py-2 text-sm">Вийти з адмінки</button></div>}</header>
    {!authorized ? <section className="mx-auto mt-20 max-w-lg border border-[#493b36] bg-[#1a1715] p-7 sm:p-10"><p className="text-xs font-bold tracking-[.16em] text-[#b52830]">ЗАКРИТИЙ ДОСТУП</p><h1 className="mt-3 text-4xl font-black">Супер-адміністратор</h1><p className="mt-4 text-sm leading-6 text-[#b2a79b]">Увійди через підтверджений Google-акаунт, якому власник проєкту надав права адміністратора.</p><button type="button" disabled={busy} onClick={()=>void login()} className="mt-7 h-12 w-full border border-[#5a4942] font-bold disabled:opacity-40">{busy?"Перевіряю доступ…":"Продовжити через Google"}</button>{message&&<p className="mt-4 text-sm leading-6 text-[#e08c8c]">{message}</p>}</section> : <>
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4"><div><p className="text-xs font-bold tracking-[.16em] text-[#b52830]">КЕРУВАННЯ ГРОЮ</p><h1 className="mt-2 text-4xl font-black sm:text-5xl">Статистика</h1></div><button onClick={()=>refresh().catch(error=>setMessage(error.message))} className="border border-[#5a4942] px-4 py-3">Оновити дані</button></div>
      {stats&&<><div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-6">{[["Акаунти",stats.totals.users],["Активні кімнати",stats.current.activeRooms],["Партії зараз",stats.current.activeGames],["Гравці онлайн",stats.current.playersOnline],["Кімнати загалом",stats.totals.rooms],["Завершені партії",stats.totals.finished]].map(([label,value])=><div key={label} className="border border-[#493b36] bg-[#1a1715] p-5"><p className="m-0 text-sm text-[#b2a79b]">{label}</p><strong className="mt-3 block text-4xl font-black">{value}</strong></div>)}</div><p className="mt-3 text-xs text-[#8f8377]">Джерело: {stats.storage === "firestore" ? "Firebase Cloud Firestore" : "поточна сесія сервера"}. Усього розпочатих партій: {stats.totals.games}.</p></>}
      <div className="mt-9 grid gap-8 xl:grid-cols-[minmax(320px,1fr)_minmax(0,2fr)]"><section className="h-fit border border-[#493b36] bg-[#1a1715] p-6"><h2 className="m-0 text-2xl font-bold">Нова кімната</h2><p className="mt-2 text-sm text-[#b2a79b]">Перший гравець за посиланням автоматично стане організатором.</p><form onSubmit={createRoom} className="mt-5"><label className="mb-2 block text-sm">Назва кімнати</label><input required minLength={2} maxLength={60} value={name} onChange={event=>setName(event.target.value)} placeholder="Наприклад, Вечірня партія" className="h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 outline-none focus:border-[#a9252d]"/><button disabled={busy||name.trim().length<2} className="mt-3 h-12 w-full bg-[#a9252d] font-bold disabled:opacity-40">{busy?"Створюю…":"Створити кімнату й посилання"}</button></form>{createdLink&&<div className="mt-5 border border-[#493b36] p-4"><p className="m-0 text-xs text-[#b2a79b]">ПОСИЛАННЯ ДЛЯ ГРАВЦІВ</p><a className="mt-2 block break-all text-lg font-bold text-[#f3eee7]" href={createdLink}>{createdLink}</a><button onClick={()=>void copy()} className="mt-3 border border-[#5a4942] px-4 py-2">Скопіювати</button></div>}</section>
        <section className="border border-[#493b36] bg-[#1a1715] p-6"><h2 className="m-0 text-2xl font-bold">Кімнати на сервері</h2><div className="mt-4 overflow-x-auto"><table className="w-full min-w-[560px] border-collapse text-left"><thead><tr className="border-b border-[#493b36] text-xs text-[#b2a79b]"><th className="py-3 pr-3">НАЗВА</th><th className="py-3 pr-3">КОД</th><th className="py-3 pr-3">СТАН</th><th className="py-3 pr-3">ГРАВЦІ</th><th className="py-3">ПОСИЛАННЯ</th></tr></thead><tbody>{rooms.map(room=><tr key={room.code} className="border-b border-[#342c28]"><td className="py-4 pr-3 font-semibold">{room.name}</td><td className="py-4 pr-3 font-mono font-bold">{room.code}</td><td className="py-4 pr-3">{room.status === "lobby" ? "Очікування" : room.status === "game" ? "У грі" : "Завершена"}</td><td className="py-4 pr-3">{room.connected}/{room.players}</td><td className="py-4"><a className="text-[#d5bba0] underline" href={`/${room.code}`} target="_blank" rel="noreferrer">Відкрити</a></td></tr>)}</tbody></table>{rooms.length===0&&<p className="text-[#8f8377]">Поки немає кімнат у пам’яті сервера.</p>}</div></section></div>
      <section className="mt-9 border border-[#493b36] bg-[#1a1715] p-6"><div className="flex flex-wrap items-end justify-between gap-3"><div><h2 className="m-0 text-2xl font-bold">Акаунти гравців</h2><p className="mt-2 text-sm text-[#b2a79b]">До 200 останніх зареєстрованих акаунтів.</p></div><span className="text-sm text-[#8f8377]">{users.length} акаунтів</span></div><div className="mt-5 overflow-x-auto"><table className="w-full min-w-[760px] border-collapse text-left"><thead><tr className="border-b border-[#493b36] text-xs text-[#b2a79b]"><th className="py-3 pr-3">ІМ’Я / ПОШТА</th><th className="py-3 pr-3">СТАН</th><th className="py-3 pr-3">ЗГОДА</th><th className="py-3">КЕРУВАННЯ</th></tr></thead><tbody>{users.map(user=><tr key={user.id} className="border-b border-[#342c28] align-top"><td className="py-4 pr-4">{editing===user.id?<input value={editName} onChange={event=>setEditName(event.target.value)} maxLength={60} className="h-10 border border-[#493b36] bg-[#100e0d] px-3"/>:<><strong className="block">{user.displayName||"Гравець"}</strong><small className="text-[#a99d91]">{user.email||"Немає пошти"}</small></>}</td><td className="py-4 pr-4">{user.blocked?<span className="text-[#e08c8c]">Заблоковано{user.blockReason?` · ${user.blockReason}`:""}</span>:"Активний"}</td><td className="py-4 pr-4 text-sm">{user.privacyConsent??"Не зафіксовано"}</td><td className="py-4"><div className="flex flex-wrap gap-2">{editing===user.id?<><button disabled={busy||editName.trim().length<2} onClick={()=>void updateUser(user,{displayName:editName.trim()})} className="border border-[#5a4942] px-3 py-2">Зберегти ім’я</button><button onClick={()=>setEditing("")} className="border border-[#5a4942] px-3 py-2">Скасувати</button></>:<button onClick={()=>{setEditing(user.id);setEditName(user.displayName);}} className="border border-[#5a4942] px-3 py-2">Редагувати</button>}{user.blocked?<button disabled={busy} onClick={()=>void updateUser(user,{blocked:false})} className="border border-[#5a4942] px-3 py-2">Розблокувати</button>:<><input aria-label="Причина блокування" value={editing===`reason:${user.id}`?blockReason:""} onFocus={()=>setEditing(`reason:${user.id}`)} onChange={event=>setBlockReason(event.target.value)} placeholder="Причина блокування" maxLength={300} className="h-10 w-44 border border-[#493b36] bg-[#100e0d] px-2"/><button disabled={busy} onClick={()=>void updateUser(user,{blocked:true,blockReason:blockReason||"Порушення правил спільноти"})} className="border border-[#75383a] px-3 py-2 text-[#e08c8c]">Заблокувати</button></>}</div></td></tr>)}</tbody></table>{users.length===0&&<p className="text-[#8f8377]">Після реєстрації акаунти з’являться тут.</p>}</div></section>
      <section className="mt-9 border border-[#493b36] bg-[#1a1715] p-6"><div className="flex items-end justify-between gap-3"><div><h2 className="m-0 text-2xl font-bold">Події модерації</h2><p className="mt-2 text-sm text-[#b2a79b]">Останні збережені повідомлення, які отримали попередження.</p></div><span className="text-sm text-[#8f8377]">{reports.length} записів</span></div><div className="mt-4 divide-y divide-[#342c28]">{reports.map(report=><article key={report.id} className="py-4"><div className="flex flex-wrap justify-between gap-2"><strong>{report.playerName||"Гравець"} · кімната {report.roomCode||"—"}</strong><time className="text-sm text-[#8f8377]">{report.createdAt?new Date(report.createdAt).toLocaleString("uk-UA"):"час невідомий"}</time></div><p className="mt-2 text-sm text-[#d8c9b8]">Попередження {report.warning??"—"}: {report.text||"Без тексту"}</p></article>)}{reports.length===0&&<p className="py-4 text-[#8f8377]">Поки немає записів модерації.</p>}</div></section>
      {message&&<p className="mt-5 text-sm text-[#d8c9b8]">{message}</p>}
    </>}
  </main>;
}
