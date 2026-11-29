"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { applyActionCode, checkActionCode, confirmPasswordReset, verifyPasswordResetCode } from "@firebase/auth";
import { firebaseAuth } from "@/lib/firebase";

const input = "mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-white outline-none focus:border-[#a9252d]";
const button = "min-h-12 w-full bg-[#a9252d] px-4 font-bold text-[#fff7ee] disabled:cursor-not-allowed disabled:opacity-40";

function isStrongEnough(password: string) {
  return password.length >= 6
    && /[A-ZА-ЯІЇЄҐ]/.test(password)
    && /[0-9]/.test(password)
    && /[^A-Za-zА-Яа-яІіЇїЄєҐґ0-9\s]/.test(password);
}

function passwordError(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";
  if (code === "auth/weak-password") return "Пароль має містити щонайменше 6 символів, велику літеру, цифру та спеціальний знак.";
  if (code === "auth/expired-action-code" || code === "auth/invalid-action-code") return "Посилання вже використане або термін його дії завершився. Повернися на сайт і запроси нове.";
  if (code === "auth/network-request-failed") return "Не вдалося з’єднатися з Firebase. Перевір інтернет і спробуй ще раз.";
  return "Не вдалося змінити пароль. Спробуй запросити нове посилання.";
}

export default function ResetPasswordPage() {
  const [actionCode, setActionCode] = useState("");
  const [actionMode, setActionMode] = useState("");
  const [email, setEmail] = useState("");
  const [checking, setChecking] = useState(true);
  const [validLink, setValidLink] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [complete, setComplete] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("oobCode") ?? "";
    const mode = params.get("mode");
    setActionCode(code);
    setActionMode(mode ?? "");

    if (!firebaseAuth || !code || !["resetPassword", "verifyEmail", "recoverEmail"].includes(mode ?? "")) {
      setMessage("Посилання неповне або неправильне. Повернися на головну й запроси нове.");
      setChecking(false);
      return;
    }

    const validation = mode === "resetPassword"
      ? verifyPasswordResetCode(firebaseAuth, code).then(accountEmail => setEmail(accountEmail))
      : checkActionCode(firebaseAuth, code).then(info => setEmail(info.data.email ?? ""));

    void validation.then(() => setValidLink(true))
      .catch(error => setMessage(passwordError(error)))
      .finally(() => setChecking(false));
  }, []);

  const applyEmailAction = async () => {
    setMessage("");
    if (!firebaseAuth || !actionCode) {
      setMessage("Не вдалося перевірити посилання. Запроси нове й спробуй ще раз.");
      return;
    }
    setBusy(true);
    try {
      await applyActionCode(firebaseAuth, actionCode);
      setComplete(true);
    } catch (error) {
      setMessage(passwordError(error));
    } finally {
      setBusy(false);
    }
  };

  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (password !== confirmPassword) {
      setMessage("Паролі не збігаються.");
      return;
    }
    if (!isStrongEnough(password)) {
      setMessage("Пароль має містити щонайменше 6 символів, велику літеру, цифру та спеціальний знак.");
      return;
    }
    if (!firebaseAuth || !actionCode) {
      setMessage("Не вдалося перевірити посилання. Запроси нове для скидання пароля.");
      return;
    }

    setBusy(true);
    try {
      await confirmPasswordReset(firebaseAuth, actionCode, password);
      setComplete(true);
    } catch (error) {
      setMessage(passwordError(error));
    } finally {
      setBusy(false);
    }
  };

  const passwordChecks = [
    { label: "Щонайменше 6 символів", valid: password.length >= 6 },
    { label: "Велика літера", valid: /[A-ZА-ЯІЇЄҐ]/.test(password) },
    { label: "Цифра", valid: /[0-9]/.test(password) },
    { label: "Спеціальний знак", valid: /[^A-Za-zА-Яа-яІіЇїЄєҐґ0-9\s]/.test(password) },
  ];

  return <main className="grid min-h-screen place-items-center bg-[#100e0d] px-4 py-10 text-[#f0ece7]">
    <section className="w-full max-w-md border border-[#493b36] bg-[#171412] p-6 sm:p-8" aria-labelledby="reset-title">
      <p className="text-xs font-bold tracking-[.16em] text-[#b52830]">SECRET HITLER ONLINE</p>
      <h1 id="reset-title" className="mt-2 text-3xl font-black">{complete ? actionMode === "verifyEmail" ? "Пошту підтверджено" : actionMode === "recoverEmail" ? "Пошту відновлено" : "Пароль змінено" : actionMode === "verifyEmail" ? "Підтверди пошту" : actionMode === "recoverEmail" ? "Віднови пошту" : "Створи новий пароль"}</h1>

      {checking ? <p className="mt-6 text-sm leading-6 text-[#bdb2a7]">Перевіряємо посилання…</p> : null}

      {!checking && validLink && !complete && actionMode === "resetPassword" && <>
        <p className="mt-3 text-sm leading-6 text-[#bdb2a7]">Для акаунта <span className="text-white">{email}</span> задай новий пароль і підтвердь його.</p>
        <form onSubmit={event => void submit(event)} className="mt-6 space-y-4">
          <label className="block text-sm text-[#bdb2a7]">Новий пароль
            <input required minLength={6} autoComplete="new-password" type={showPasswords ? "text" : "password"} value={password} onChange={event => setPassword(event.target.value)} className={input}/>
          </label>
          <label className="block text-sm text-[#bdb2a7]">Повтори новий пароль
            <span className="relative mt-1 block">
              <input required minLength={6} autoComplete="new-password" type={showPasswords ? "text" : "password"} value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} className={`${input} pr-12`}/>
              <button type="button" onClick={() => setShowPasswords(value => !value)} aria-label={showPasswords ? "Сховати пароль" : "Показати пароль"} aria-pressed={showPasswords} className="absolute inset-y-0 right-0 grid w-12 place-items-center text-[#b2a79b] hover:text-white">
                {showPasswords ? <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="m3 3 18 18M10.6 10.7a2 2 0 0 0 2.7 2.7"/><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 9 7 9 7a16 16 0 0 1-3.1 3.7M6.2 6.3C3.9 8 3 12 3 12s3.8 7 9 7c1.1 0 2.1-.3 3-.7"/></svg> : <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M2.5 12s3.4-7 9.5-7 9.5 7 9.5 7-3.4 7-9.5 7-9.5-7-9.5-7Z"/><circle cx="12" cy="12" r="2.5"/></svg>}
              </button>
            </span>
          </label>
          <ul aria-label="Вимоги до пароля" className="grid gap-1 text-sm sm:grid-cols-2">{passwordChecks.map(check => <li key={check.label} className={check.valid ? "text-[#a9c7a4]" : "text-[#8f8377]"}><span aria-hidden="true" className="mr-2">{check.valid ? "✓" : "○"}</span>{check.label}</li>)}</ul>
          {confirmPassword && password !== confirmPassword && <p className="text-sm text-[#e2b4a5]">Паролі не збігаються.</p>}
          <button className={button} disabled={busy || !isStrongEnough(password) || password !== confirmPassword}>{busy ? "Зберігаємо…" : "Зберегти новий пароль"}</button>
        </form>
      </>}

      {!checking && validLink && !complete && actionMode === "verifyEmail" && <>
        <p className="mt-3 text-sm leading-6 text-[#bdb2a7]">Підтвердь адресу {email && <span className="text-white">{email}</span>}, натиснувши кнопку нижче.</p>
        <button type="button" onClick={() => void applyEmailAction()} disabled={busy} className={`${button} mt-6`}>{busy ? "Підтверджуємо…" : "Підтвердити пошту"}</button>
      </>}

      {!checking && validLink && !complete && actionMode === "recoverEmail" && <>
        <p className="mt-3 text-sm leading-6 text-[#bdb2a7]">Підтвердь відновлення адреси акаунта кнопкою нижче.</p>
        <button type="button" onClick={() => void applyEmailAction()} disabled={busy} className={`${button} mt-6`}>{busy ? "Відновлюємо…" : "Відновити адресу"}</button>
      </>}

      {complete && <p className="mt-4 text-sm leading-6 text-[#bdb2a7]">{actionMode === "verifyEmail" ? "Адресу електронної пошти підтверджено." : actionMode === "recoverEmail" ? "Адресу електронної пошти відновлено." : "Новий пароль збережено. Тепер можеш увійти у свій акаунт."}</p>}
      {message && <p role="status" className="mt-5 text-sm leading-6 text-[#e2b4a5]">{message}</p>}
      {!checking && <Link href="/" className="mt-6 inline-block text-sm text-[#e3c19f] underline">На головну</Link>}
    </section>
  </main>;
}
