"use client";

import { useCallback, useEffect, useState } from "react";
import { getRedirectResult, GoogleAuthProvider, signInWithPopup, signInWithRedirect, type User } from "@firebase/auth";
import { useRouter } from "next/navigation";
import { firebaseAuth } from "@/lib/firebase";

const apiBase = process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_SOCKET_URL ?? `${typeof window !== "undefined" ? window.location.protocol : "http:"}//${typeof window !== "undefined" ? window.location.hostname : "localhost"}:4000`;

export default function AdminLoginPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");

  const completeGoogleLogin = useCallback(async (user: User) => {
    const idToken = await user.getIdToken(true);
    const response = await fetch(`${apiBase}/auth/admin/login`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error ?? "Не вдалося підтвердити права адміністратора.");
    router.replace("/admin");
  }, [router]);

  useEffect(() => {
    let alive = true;
    const initialize = async () => {
      if (!firebaseAuth) {
        setMessage("Firebase ще не налаштований.");
        setReady(true);
        return;
      }
      try {
        const result = await getRedirectResult(firebaseAuth);
        if (result) {
          setBusy(true);
          await completeGoogleLogin(result.user);
          return;
        }
        const response = await fetch(`${apiBase}/auth/admin/me`, { credentials: "include" });
        if (response.ok) {
          router.replace("/admin");
          return;
        }
      } catch (error) {
        if (alive) setMessage(error instanceof Error ? error.message : "Не вдалося завершити вхід через Google.");
      } finally {
        if (alive) { setBusy(false); setReady(true); }
      }
    };
    void initialize();
    return () => { alive = false; };
  }, [completeGoogleLogin, router]);

  const login = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (!firebaseAuth) throw new Error("Firebase ще не налаштований.");
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({ prompt: "select_account" });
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
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Не вдалося увійти через Google.");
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
      <h1 className="mt-3 text-4xl font-black">Супер-адміністратор</h1>
      <p className="mt-4 text-sm leading-6 text-[#b2a79b]">Увійди через підтверджений Google-акаунт, якому власник проєкту надав права адміністратора.</p>
      <button type="button" disabled={busy || !ready} onClick={() => void login()} className="mt-7 h-12 w-full bg-[#a9252d] font-bold disabled:opacity-40">
        {busy ? "Перевіряю доступ…" : ready ? "Продовжити через Google" : "Перевіряю сесію…"}
      </button>
      {message && <p role="status" className="mt-4 text-sm leading-6 text-[#e08c8c]">{message}</p>}
    </section>
  </main>;
}
