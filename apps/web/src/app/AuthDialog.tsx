"use client";

import { useState } from "react";
import { createUserWithEmailAndPassword, getAdditionalUserInfo, GoogleAuthProvider, sendEmailVerification, sendPasswordResetEmail, signInWithEmailAndPassword, signInWithPopup, updateProfile } from "@firebase/auth";
import { firebaseAuth } from "@/lib/firebase";

const fallbackApi = typeof window !== "undefined" && !["localhost", "127.0.0.1"].includes(window.location.hostname) ? "https://secret-hitler-api-p9hi.onrender.com" : "http://localhost:4000";
const apiBase = process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_SOCKET_URL ?? fallbackApi;
const button = "min-h-12 w-full bg-[#a9252d] px-4 font-bold text-[#fff7ee] disabled:cursor-not-allowed disabled:opacity-40";
const input = "mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-white outline-none focus:border-[#a9252d]";
type Mode = "login" | "register" | "reset";

function explainAuthError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  if (code === "auth/network-request-failed") {
    return "Не вдалося з’єднатися з Firebase. Перевір інтернет і тимчасово вимкни блокувальник запитів для цього сайту. Якщо це опублікований сайт, перевір, що його домен додано у Firebase → Authentication → Settings → Authorized domains.";
  }
  if (code === "auth/popup-blocked") return "Браузер заблокував вікно Google. Дозволь спливні вікна для цього сайту й повтори спробу.";
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") return "Вхід через Google скасовано. Спробуй ще раз.";
  if (code === "auth/app-not-authorized" || code === "auth/invalid-app-credential") {
    return "Firebase відхилив адресу сайту. Перевір Authorized domains і обмеження веб API-ключа в Google Cloud.";
  }
  if (code === "auth/internal-error" || code === "auth/invalid-api-key") {
    return "Firebase відхилив запит. Перевір, чи активний Google у Firebase Authentication → Sign-in method, чи дозволений домен сайту та чи API-ключ Firebase не має зайвих обмежень.";
  }
  if (code === "auth/invalid-credential" || code === "auth/wrong-password" || code === "auth/user-not-found") {
    return "Не вдалося увійти. Перевір email і пароль. Якщо акаунт ще не створений — обери «Реєстрація», а якщо забув пароль — натисни «Забув пароль».";
  }
  if (code === "auth/unauthorized-domain") return "Домен localhost не дозволений у Firebase Authentication → Settings → Authorized domains.";
  if (code === "auth/operation-not-allowed") return "Цей спосіб входу вимкнений у Firebase Authentication → Sign-in method.";
  return error instanceof Error ? error.message : "Не вдалося виконати запит.";
}

export default function AuthDialog({ open, onClose, onSuccess }: { open: boolean; onClose: () => void; onSuccess: () => void }) {
  const [mode, setMode] = useState<Mode>("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const passwordChecks = [
    { label: "Щонайменше 6 символів", valid: password.length >= 6 },
    { label: "Велика літера", valid: /[A-ZА-ЯІЇЄҐ]/.test(password) },
    { label: "Цифра", valid: /[0-9]/.test(password) },
    { label: "Спеціальний знак, наприклад ! або #", valid: /[^A-Za-zА-Яа-яІіЇїЄєҐґ0-9\s]/.test(password) },
  ];
  const passwordIsValid = passwordChecks.every(check => check.valid);
  if (!open) return null;

  const saveConsent = async () => {
    const user = firebaseAuth?.currentUser;
    if (!user) throw new Error("Сесія користувача не знайдена.");
    const idToken = await user.getIdToken();
    const response = await fetch(`${apiBase}/auth/consent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
      body: JSON.stringify({ version: "1.1" }),
    });
    if (!response.ok) throw new Error("Не вдалося зберегти згоду. Спробуй ще раз.");
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      if (!firebaseAuth) throw new Error("Firebase ще не налаштований.");
      if (mode === "reset") {
        await sendPasswordResetEmail(firebaseAuth, email.trim(), {
          url: `${window.location.origin}/`,
          handleCodeInApp: false,
        });
        setMessage("Якщо адреса зареєстрована, на неї надійде лист для скидання пароля.");
        return;
      }
      if (mode === "register") {
        if (!accepted) throw new Error("Підтвердь згоду з політикою конфіденційності.");
        if (password !== confirmPassword) throw new Error("Паролі не збігаються.");
        if (!passwordIsValid) {
          throw new Error("Пароль має містити щонайменше 6 символів, велику літеру, цифру та спеціальний знак.");
        }
        const credential = await createUserWithEmailAndPassword(firebaseAuth, email.trim(), password);
        await updateProfile(credential.user, { displayName: displayName.trim() });
        await saveConsent();
        await sendEmailVerification(credential.user);
        setMessage("Акаунт створено. Підтвердь адресу за посиланням із листа перед входом у гру.");
        return;
      }
      const credential = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
      if (!credential.user.emailVerified) {
        await sendEmailVerification(credential.user);
        await firebaseAuth.signOut();
        throw new Error("Спершу підтвердь пошту. Ми надіслали новий лист із посиланням.");
      }
      onSuccess();
      onClose();
    } catch (error) {
      setMessage(explainAuthError(error));
    } finally {
      setBusy(false);
    }
  };

  const google = async () => {
    setBusy(true);
    setMessage("");
    try {
      if (!firebaseAuth) throw new Error("Firebase ще не налаштований.");
      if (mode === "register" && !accepted) throw new Error("Підтвердь згоду з політикою перед реєстрацією.");
      const result = await signInWithPopup(firebaseAuth, new GoogleAuthProvider());
      const isNewUser = getAdditionalUserInfo(result)?.isNewUser ?? false;
      if (mode === "login" && isNewUser) {
        await firebaseAuth.signOut();
        setMode("register");
        setMessage("Для нового акаунта спершу підтвердь згоду з політикою у вкладці «Реєстрація», а потім продовж через Google.");
        return;
      }
      if (mode === "register") await saveConsent();
      onSuccess();
      onClose();
    } catch (error) {
      setMessage(explainAuthError(error));
    } finally {
      setBusy(false);
    }
  };

  const title = mode === "login" ? "Увійти" : mode === "register" ? "Створити акаунт" : "Скинути пароль";
  const changeMode = (next: Mode) => {
    setMode(next);
    setMessage("");
    setAccepted(false);
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
  };
  const passwordInput = (value: string, onChange: (value: string) => void, autocomplete: string, label: string) => (
    <label className="block text-sm text-[#bdb2a7]">{label}
      <span className="relative mt-1 block">
        <input required type={showPassword ? "text" : "password"} minLength={mode === "register" ? 6 : 1} autoComplete={autocomplete} value={value} onChange={event => onChange(event.target.value)} className={`${input} pr-12`} />
        <button type="button" onClick={() => setShowPassword(value => !value)} aria-label={showPassword ? "Сховати пароль" : "Показати пароль"} aria-pressed={showPassword} className="absolute inset-y-0 right-0 grid w-12 place-items-center text-[#b2a79b] hover:text-white">
          {showPassword ? <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 9 7 9 7a16 16 0 0 1-3.1 3.7M6.2 6.3C3.9 8 3 12 3 12s3.8 7 9 7c1.1 0 2.1-.3 3-.7"/></svg> : <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M2.5 12s3.4-7 9.5-7 9.5 7 9.5 7-3.4 7-9.5 7-9.5-7-9.5-7Z"/><circle cx="12" cy="12" r="2.5"/></svg>}
        </button>
      </span>
    </label>
  );

  return <div className="fixed inset-0 z-[80] grid place-items-center bg-black/80 p-4" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="auth-title" className="max-h-[90vh] w-full max-w-md overflow-y-auto border border-[#493b36] bg-[#171412] p-6 sm:p-8">
      <div className="flex items-start justify-between"><div><p className="text-xs font-bold tracking-[.16em] text-[#b52830]">SECRET HITLER ONLINE</p><h2 id="auth-title" className="mt-2 text-3xl font-black">{title}</h2></div><button onClick={onClose} aria-label="Закрити" className="px-2 text-2xl text-[#a99d91]">×</button></div>
      {mode !== "reset" && <div className="mt-6 grid grid-cols-2 border-b border-[#493b36] text-sm"><button onClick={() => changeMode("login")} className={`py-3 ${mode === "login" ? "border-b-2 border-[#b52830] text-white" : "text-[#a99d91]"}`}>Вхід</button><button onClick={() => changeMode("register")} className={`py-3 ${mode === "register" ? "border-b-2 border-[#b52830] text-white" : "text-[#a99d91]"}`}>Реєстрація</button></div>}

      {mode === "login" && <><button disabled={busy} onClick={() => void google()} className="mt-5 min-h-12 w-full border border-[#5a4942] font-semibold disabled:opacity-40">Продовжити через Google</button><div className="my-4 flex items-center gap-3 text-xs text-[#8f8377]"><span className="h-px flex-1 bg-[#493b36]"/>АБО ПОШТОЮ<span className="h-px flex-1 bg-[#493b36]"/></div></>}

      <form onSubmit={event => void submit(event)} className="space-y-3">
        {mode === "register" && <label className="block text-sm text-[#bdb2a7]">Ім’я<input required minLength={2} maxLength={60} autoComplete="name" value={displayName} onChange={event => setDisplayName(event.target.value)} className={input}/></label>}
        <label className="block text-sm text-[#bdb2a7]">Електронна пошта<input required type="email" autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} className={input}/></label>
        {mode !== "reset" && passwordInput(password, setPassword, mode === "register" ? "new-password" : "current-password", "Пароль")}
        {mode === "register" && <ul aria-label="Вимоги до пароля" className="-mt-1 grid gap-1 text-sm sm:grid-cols-2">{passwordChecks.map(check => <li key={check.label} className={check.valid ? "text-[#a9c7a4]" : "text-[#8f8377]"}><span aria-hidden="true" className="mr-2">{check.valid ? "✓" : "○"}</span>{check.label}</li>)}</ul>}
        {mode === "register" && <>{passwordInput(confirmPassword, setConfirmPassword, "new-password", "Підтверди пароль")}<label className="flex items-start gap-3 pt-2 text-sm leading-6 text-[#bdb2a7]"><input className="mt-1 accent-[#a9252d]" type="checkbox" checked={accepted} onChange={event => setAccepted(event.target.checked)}/><span>Погоджуюся з <a className="text-[#e3c19f] underline" href="/privacy" target="_blank" rel="noreferrer">Політикою конфіденційності та обробки даних</a>. У ній описані модерація й обробка чату.</span></label></>}
        {mode === "login" && <button type="button" className="text-sm text-[#d7b9a1] underline" onClick={() => changeMode("reset")}>Забув пароль</button>}
        <button className={button} disabled={busy || (mode === "register" && (!accepted || !passwordIsValid || password !== confirmPassword))}>{busy ? "Зачекай…" : mode === "reset" ? "Надіслати посилання" : mode === "register" ? "Зареєструватися" : "Увійти"}</button>
      </form>
      {mode === "register" && <><div className="my-4 flex items-center gap-3 text-xs text-[#8f8377]"><span className="h-px flex-1 bg-[#493b36]"/>АБО<span className="h-px flex-1 bg-[#493b36]"/></div><button disabled={busy || !accepted} onClick={() => void google()} className="min-h-12 w-full border border-[#5a4942] font-semibold disabled:opacity-40">Зареєструватися через Google</button></>}
      {mode === "register" && password !== confirmPassword && confirmPassword.length > 0 && <p className="mt-3 text-sm text-[#e2b4a5]">Паролі не збігаються.</p>}
      {message && <p role="status" className="mt-4 text-sm leading-6 text-[#e2b4a5]">{message}</p>}
    </section>
  </div>;
}
