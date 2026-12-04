"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";

const apiBase = process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_SOCKET_URL ?? `${typeof window !== "undefined" ? window.location.protocol : "http:"}//${typeof window !== "undefined" ? window.location.hostname : "localhost"}:4000`;

export default function AdminLoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let alive = true;
    void fetch(`${apiBase}/auth/admin/me`, { credentials: "include" })
      .then(response => {
        if (response.ok) router.replace("/admin");
      })
      .catch(() => {
        if (alive) setMessage("Не вдалося зв’язатися із сервером входу.");
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => { alive = false; };
  }, [router]);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`${apiBase}/auth/admin/login`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error ?? "Не вдалося увійти.");
      router.replace("/admin");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не вдалося увійти.");
    } finally {
      setBusy(false);
    }
  };

  return <main className="min-h-screen bg-[#100e0d] px-4 py-8 text-[#f3eee7] sm:px-8">
    <header className="mx-auto flex max-w-6xl items-center justify-between border-b border-[#493b36] pb-5">
      <a href="/" className="text-xl font-black tracking-[.12em]">SECRET HITLER <span className="font-normal text-[#b52830]">/ АДМІН</span></a>
      <a href="/" className="text-sm text-[#b2a79b] hover:text-white">На головну</a>
    </header>
    <section className="mx-auto mt-20 max-w-lg border border-[#493b36] bg-[#1a1715] p-7 sm:p-10">
      <p className="text-xs font-bold tracking-[.16em] text-[#b52830]">ЗАХИЩЕНИЙ ВХІД</p>
      <h1 className="mt-3 text-4xl font-black">Адміністратор</h1>
      <p className="mt-4 text-sm leading-6 text-[#b2a79b]">Вхід за окремим логіном і паролем. Користувацька авторизація через пошту працює окремо.</p>
      <form onSubmit={login} className="mt-7 space-y-4">
        <label className="block text-sm text-[#d8c9b8]">Логін
          <input required autoComplete="username" value={username} onChange={event => setUsername(event.target.value)} className="mt-2 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 outline-none focus:border-[#a9252d]" />
        </label>
        <label className="block text-sm text-[#d8c9b8]">Пароль
          <input required type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} className="mt-2 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 outline-none focus:border-[#a9252d]" />
        </label>
        <button type="submit" disabled={busy || !ready} className="h-12 w-full bg-[#a9252d] font-bold disabled:opacity-40">
          {busy ? "Перевіряю доступ…" : ready ? "Увійти" : "Перевіряю сесію…"}
        </button>
      </form>
      <p className="mt-4 text-xs leading-5 text-[#8f8377]">Адміністративні акаунти створює власник проєкту. Скидання пароля через пошту вимкнене.</p>
      {message && <p role="status" className="mt-4 text-sm leading-6 text-[#e08c8c]">{message}</p>}
    </section>
  </main>;
}
