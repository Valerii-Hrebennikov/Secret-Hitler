"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { QRCodeSVG } from "qrcode.react";
import { EmailAuthProvider, GoogleAuthProvider, onAuthStateChanged, reauthenticateWithCredential, reauthenticateWithPopup, signOut as firebaseSignOut, updatePassword, updateProfile, verifyBeforeUpdateEmail, type User } from "@firebase/auth";
import { firebaseAuth, firebaseConfigured } from "@/lib/firebase";
import AuthDialog from "./AuthDialog";
import type { Party, Policy, PrivateMembershipCard, PrivateRoleCard, PublicPlayer, PublicRoom, Role } from "@sho/shared";

type Notice = { type: "success" | "error"; text: string };
type Account = { id: string; email: string; displayName: string };
type OwnedRoom = { code: string; name: string; status: string; players: number; connected: number };
type ChatMessage = { id: string; playerId: string; playerName: string; text: string; createdAt: string };
const fallbackApi = typeof window !== "undefined" && !["localhost", "127.0.0.1"].includes(window.location.hostname) ? "https://secret-hitler-api-p9hi.onrender.com" : "http://localhost:4000";
const apiBase = process.env.NEXT_PUBLIC_API_URL ?? process.env.NEXT_PUBLIC_SOCKET_URL ?? fallbackApi;
const panel = "border border-[#493b36] bg-[#1a1715] p-5 sm:p-7";
const button = "min-h-12 border border-[#5a4942] bg-transparent px-4 font-semibold text-[#f4eee5] disabled:cursor-not-allowed disabled:opacity-40";
const primary = "min-h-12 bg-[#a9252d] px-5 font-bold text-[#fff7ee] disabled:cursor-not-allowed disabled:opacity-40";
const roleName: Record<Role, string> = { liberal: "Ліберал", fascist: "Фашист", hitler: "Гітлер" };
const partyName: Record<Party, string> = { liberal: "Ліберальна партія", fascist: "Фашистська партія" };
const avatarOptions = [{id:"detective",name:"Детектив",mark:"⌕"},{id:"diplomat",name:"Дипломат",mark:"♜"},{id:"journalist",name:"Журналіст",mark:"✦"},{id:"advisor",name:"Радник",mark:"♟"},{id:"observer",name:"Спостерігач",mark:"◉"},{id:"agent",name:"Агент",mark:"♠"}];
const accessoryOptions = [{id:"none",name:"Без аксесуара",mark:"—"},{id:"hat",name:"Капелюх",mark:"♧"},{id:"glasses",name:"Окуляри",mark:"⌕"},{id:"monocle",name:"Монокль",mark:"◉"},{id:"rose",name:"Троянда",mark:"✿"},{id:"feather",name:"Перо",mark:"〽"}];
function PlayerPortrait({name,avatar="detective",accessory="none",large=false}:{name:string;avatar?:string;accessory?:string;large?:boolean}) { const option=avatarOptions.find(item=>item.id===avatar)??avatarOptions[0]; const extra=accessoryOptions.find(item=>item.id===accessory); return <span role="img" aria-label={`Образ гравця ${name}: ${option.name}`} className={`sh-portrait sh-portrait-${avatar} ${large?"sh-portrait-large":""}`}><span>{option.mark}</span>{extra&&extra.id!=="none"&&<i>{extra.mark}</i>}</span>; }

function LawCard({ party, children, onClick, selected, disabled }: { party: Policy | "yes" | "no"; children: React.ReactNode; onClick?: () => void; selected?: boolean; disabled?: boolean }) {
  const red = party === "fascist" || party === "no";
  const isVote = party === "yes" || party === "no";
  const title = party === "yes" ? "JA!" : party === "no" ? "NEIN" : party === "liberal" ? "ЛІБЕРАЛЬНИЙ ЗАКОН" : "ФАШИСТСЬКИЙ ЗАКОН";
  return <button disabled={disabled} onClick={onClick} className={`paper-card ${red ? "paper-card-dark" : "paper-card-light"} ${selected ? "paper-card-selected" : ""} ${disabled ? "cursor-default" : "cursor-pointer"}`}>
    <span className="paper-card-frame"><span className="paper-card-kicker">{isVote ? "ГОЛОСУВАННЯ УРЯДУ" : red ? "КОЛОДА ФАШИСТІВ" : "КОЛОДА ЛІБЕРАЛІВ"}</span><strong className={isVote?"paper-card-vote":"paper-card-law"}>{isVote?title:children}</strong><span className="paper-card-caption">{party === "yes" ? "( ЗА )" : party === "no" ? "( ПРОТИ )" : "ТАЄМНИЙ ЗАКОН"}</span></span>
  </button>;
}

function RoleEnvelope({ onOpen, opening }: { onOpen: () => void; opening: boolean }) {
  return <button onClick={onOpen} className={`envelope-object ${opening ? "envelope-object-opening" : ""}`} aria-label="Відкрити конверт із секретною роллю">
    <span className="envelope-paper"/><span className="envelope-fold"/><span className="envelope-front"/><span className="envelope-flap"/><span className="envelope-stamp">SH</span>
  </button>;
}

function SecretRoleCard({ card, onDismiss }: { card: PrivateRoleCard; onDismiss: () => void }) {
  return <button className={`secret-role-card role-card-${card.role}`} onClick={onDismiss} aria-label="Натисни, щоб сховати свою роль">
    <span className="role-card-edge"/>
    <span className="role-emblem" aria-hidden="true"><svg viewBox="0 0 120 120"><circle cx="60" cy="60" r="53"/><circle cx="60" cy="60" r="42"/><path d="M60 20v80M20 60h80M32 32l56 56M88 32 32 88"/><path d="M60 30 73 53 99 60 73 67 60 90 47 67 21 60 47 53z"/></svg></span>
    <span className="role-card-eyebrow">ТВОЯ РОЛЬ</span><strong>{roleName[card.role]}</strong><span className="role-card-party">{partyName[card.party]}</span>
    <span className="role-card-known">{card.knownPlayers.length>0?<>Ти знаєш:<br/>{card.knownPlayers.map(p=>p.name).join(" · ")}</>:"Ти не знаєш ролей інших гравців."}</span>
    <span className="role-card-dismiss">Натисни, щоб сховати</span>
  </button>;
}

function MembershipCard({ card, onDismiss }: { card: PrivateMembershipCard; onDismiss: () => void }) {
  return <button onClick={onDismiss} className="membership-card" aria-label="Натисни, щоб сховати картку перевірки"><span className="membership-card-frame"><span className="membership-card-eyebrow">ПАРТІЙНА НАЛЕЖНІСТЬ</span><strong>{card.targetName}</strong><span className="membership-seal" aria-hidden="true">⌕</span><span className="membership-card-party">{partyName[card.party]}</span>{card.notHitler&&<span className="not-hitler-mark">NOT HITLER · ПІДТВЕРДЖЕНО</span>}<span className="membership-card-dismiss">Натисни, щоб сховати</span></span></button>;
}

function GameMusic() {
  const [playing, setPlaying] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const contextRef = useRef<AudioContext | null>(null);
  const nodesRef = useRef<OscillatorNode[]>([]);
  const gainRef = useRef<GainNode | null>(null);

  const stop = () => {
    const context = contextRef.current;
    if (!context) return;
    const nodes = nodesRef.current;
    const gain = gainRef.current;
    if (gain && context.state === "running") {
      gain.gain.cancelScheduledValues(context.currentTime);
      gain.gain.setTargetAtTime(0, context.currentTime, 0.25);
      window.setTimeout(() => { nodes.forEach(node => { try { node.stop(); } catch {} }); void context.close(); }, 900);
    } else {
      nodes.forEach(node => { try { node.stop(); } catch {} });
      void context.close();
    }
    contextRef.current = null; nodesRef.current = []; gainRef.current = null; setPlaying(false);
  };

  const start = async () => {
    if (playing) { stop(); return; }
    try {
      const context = new AudioContext();
      const master = context.createGain(); master.gain.setValueAtTime(0, context.currentTime); master.gain.setTargetAtTime(0.11, context.currentTime, 1.4); master.connect(context.destination);
      const filter = context.createBiquadFilter(); filter.type = "lowpass"; filter.frequency.value = 520; filter.Q.value = 0.7; filter.connect(master);
      const tones: Array<[number, OscillatorType, number]> = [[55, "sine", 0.24], [82.41, "triangle", 0.11], [110, "sine", 0.07], [164.81, "sine", 0.025]];
      const oscillators = tones.map(([frequency, type, volume]) => { const oscillator = context.createOscillator(); const voice = context.createGain(); oscillator.type = type; oscillator.frequency.value = frequency; voice.gain.value = volume; oscillator.connect(voice); voice.connect(filter); oscillator.start(); return oscillator; });
      contextRef.current = context; gainRef.current = master; nodesRef.current = oscillators;
      await context.resume(); setPlaying(true);
    } catch { setUnavailable(true); }
  };

  useEffect(() => () => { const context = contextRef.current; nodesRef.current.forEach(node => { try { node.stop(); } catch {} }); if (context) void context.close(); }, []);
  return <div className="flex flex-wrap items-center gap-3 border border-[#493b36] bg-[#1a1715] px-4 py-3"><button className="text-sm font-semibold text-[#e2c7a9]" onClick={() => void start()}>{playing ? "Вимкнути музику" : "Увімкнути фонову музику"}</button><span className="text-xs text-[#8f8377]">Тиха оригінальна нуарна атмосфера · гучність регулюється системою</span>{unavailable && <span role="status" className="text-xs text-[#e08c8c]">Браузер не підтримав відтворення.</span>}</div>;
}

export default function Home() {
  const [socket, setSocket] = useState<Socket | null>(null);
  const roomTabRef = useRef<Window | null>(null);
  const [name, setName] = useState(""); const [roomName, setRoomName] = useState(""); const [code, setCode] = useState(""); const [joinOnly, setJoinOnly] = useState(false); const [isPlayRoute, setIsPlayRoute] = useState(false); const [isAccountRoute, setIsAccountRoute] = useState(false); const [routeReady, setRouteReady] = useState(false);
  const [isRoomDisplay, setIsRoomDisplay] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [account, setAccount] = useState<Account | null>(null); const [accountLoading, setAccountLoading] = useState(true); const [googleConfigured, setGoogleConfigured] = useState(false); const [ownedRooms, setOwnedRooms] = useState<OwnedRoom[]>([]);
  const [profileName, setProfileName] = useState(""); const [newEmail, setNewEmail] = useState(""); const [currentPassword, setCurrentPassword] = useState(""); const [newPassword, setNewPassword] = useState(""); const [confirmNewPassword, setConfirmNewPassword] = useState(""); const [profileMessage, setProfileMessage] = useState(""); const [profileBusy, setProfileBusy] = useState(false);
  const [room, setRoom] = useState<PublicRoom | null>(null); const [playerId, setPlayerId] = useState("");
  const [selectedAvatar,setSelectedAvatar]=useState("detective"); const [selectedAccessory,setSelectedAccessory]=useState("none"); const [showCustomizer,setShowCustomizer]=useState(false); const [qrExpanded,setQrExpanded]=useState(false);
  const [roleCard, setRoleCard] = useState<PrivateRoleCard | null>(null); const [membership, setMembership] = useState<PrivateMembershipCard | null>(null);
  const [hand, setHand] = useState<Policy[]>([]); const [vetoRequest, setVetoRequest] = useState(""); const [peek, setPeek] = useState<Policy[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null); const [copied, setCopied] = useState(false); const [busy, setBusy] = useState(false);
  const [roleStage, setRoleStage] = useState<"envelope"|"opening"|"card"|null>(null); const [showRules, setShowRules] = useState(false);
  const [authOpen,setAuthOpen]=useState(false);
  const [chatMessages,setChatMessages]=useState<ChatMessage[]>([]); const [chatText,setChatText]=useState("");
  const [landingPosterRevealing,setLandingPosterRevealing]=useState(false);
  const joinUrl = useMemo(() => room && typeof window !== "undefined" ? `${window.location.origin}/${encodeURIComponent(room.code)}` : "", [room]);

  useEffect(() => {
    const syncFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  useEffect(() => {
    const displayTab = new URLSearchParams(window.location.search).get("display") === "1";
    const ownerToken = new URLSearchParams(window.location.search).get("ownerToken") ?? "";
    const s = io(process.env.NEXT_PUBLIC_SOCKET_URL ?? process.env.NEXT_PUBLIC_API_URL ?? fallbackApi, {
      withCredentials: true,
      auth: callback => {
        const current = firebaseAuth?.currentUser;
        if (!current) { callback({}); return; }
        void current.getIdToken().then(idToken => callback({ idToken })).catch(() => callback({}));
      },
    }); setSocket(s);
    const loadAccount = (user: User | null) => {
      if (!user) {
        setAccount(null);
        if (window.location.pathname === "/account") setAuthOpen(true);
        fetch(`${apiBase}/auth/me`).then(response => response.json()).then(data => setGoogleConfigured(Boolean(data.googleConfigured))).catch(() => setGoogleConfigured(firebaseConfigured)).finally(() => setAccountLoading(false));
        return;
      }
      void user.getIdToken().then(idToken => fetch(`${apiBase}/auth/me`, { headers: { Authorization: `Bearer ${idToken}` } })).then(response => response.json()).then(data => {
        const signedIn = data.user ?? { id: user.uid, email: user.email ?? "", displayName: user.displayName ?? "Гравець" };
        setAccount(signedIn); setProfileName(signedIn.displayName || user.displayName || "Гравець");
        setGoogleConfigured(Boolean(data.googleConfigured));
        setName((signedIn.displayName || user.displayName || "Гравець").slice(0, 24));
        if (window.location.pathname === "/") { window.history.replaceState({}, "", "/account"); setIsAccountRoute(true); setIsPlayRoute(false); }
      }).catch(() => { const fallback = { id: user.uid, email: user.email ?? "", displayName: user.displayName ?? "Гравець" }; setAccount(fallback); setProfileName(fallback.displayName); if (window.location.pathname === "/") { window.history.replaceState({}, "", "/account"); setIsAccountRoute(true); setIsPlayRoute(false); } }).finally(() => setAccountLoading(false));
      s.disconnect(); s.connect();
    };
    const unsubscribeAuth = firebaseAuth ? onAuthStateChanged(firebaseAuth, loadAccount) : undefined;
    if (!firebaseAuth) loadAccount(null);
    const savedCode=sessionStorage.getItem("sho-code"), savedName=sessionStorage.getItem("sho-name"), savedPlayer=sessionStorage.getItem("sho-player");
    if(savedName)setName(savedName);
    setSelectedAvatar(localStorage.getItem("sho-avatar")??"detective"); setSelectedAccessory(localStorage.getItem("sho-accessory")??"none");
    if(savedCode&&savedName&&savedPlayer){setCode(savedCode);setJoinOnly(true);}
    s.on("connect", () => { setNotice(current=>current?.text.includes("ігровому сервері")?null:current); const pathCode=decodeURIComponent(window.location.pathname.split("/").filter(Boolean).at(-1)??""); const c=displayTab?pathCode:sessionStorage.getItem("sho-code"), n=sessionStorage.getItem("sho-name"), p=sessionStorage.getItem("sho-player"), t=sessionStorage.getItem("sho-player-token"); const avatar=localStorage.getItem("sho-avatar")??"detective", accessory=localStorage.getItem("sho-accessory")??"none"; if(displayTab&&c){s.emit("room:watch",{code:c,ownerToken});}else if(c&&n&&p&&t){s.emit("room:join",{code:c,name:n,playerId:p,playerToken:t,avatar,accessory});} });
    s.on("connect_error",()=>{setNotice({type:"error",text:"Немає зв’язку з ігровим сервером. Спробуй оновити сторінку."});setBusy(false);});
    s.on("room:update",(next:PublicRoom)=>{setRoom(next);sessionStorage.setItem("sho-code",next.code);setBusy(false);setOwnedRooms(current=>current.map(item=>item.code===next.code?{...item,status:next.status,players:next.players.length,connected:next.players.filter(p=>p.connected).length}:item));});
    s.on("room:created",(created:{code:string;name:string;ownerToken:string})=>{setOwnedRooms(current=>[{code:created.code,name:created.name,status:"lobby",players:0,connected:0},...current.filter(item=>item.code!==created.code)]);const roomUrl=`/${encodeURIComponent(created.code)}?display=1&ownerToken=${encodeURIComponent(created.ownerToken)}`;if(roomTabRef.current&&!roomTabRef.current.closed){roomTabRef.current.location.href=roomUrl;}else{window.history.replaceState({},"",roomUrl);setIsAccountRoute(false);setIsPlayRoute(false);setJoinOnly(false);setIsRoomDisplay(true);}});
    s.on("room:joined",({playerId:id,playerToken}:{playerId:string;playerToken:string})=>{setPlayerId(id);sessionStorage.setItem("sho-player",id);sessionStorage.setItem("sho-player-token",playerToken);setBusy(false);});
    s.on("room:watch:joined",()=>{setIsRoomDisplay(true);setNotice(null);setBusy(false);});
    s.on("chat:message",(message:ChatMessage)=>setChatMessages(current=>[...current.slice(-99),message]));
    s.on("chat:warning",(data:{message:string})=>setNotice({type:"error",text:data.message}));
    s.on("game:role",(data:PrivateRoleCard)=>{setRoleCard(data);const key=`sho-role-seen:${sessionStorage.getItem("sho-code")}:${sessionStorage.getItem("sho-player")}`;setRoleStage(sessionStorage.getItem(key)==="1"?null:"envelope");});
    s.on("legislation:president-hand",(data:{cards:Policy[]})=>setHand(data.cards));
    s.on("legislation:chancellor-hand",(data:{cards:Policy[]})=>setHand(data.cards));
    s.on("legislation:veto-request",(data:{chancellorName?:string})=>setVetoRequest(data.chancellorName??"Канцлер"));
    s.on("game:membership-card",(data:PrivateMembershipCard)=>{const key=`sho-membership-seen:${sessionStorage.getItem("sho-code")}:${data.targetId}`;setMembership(sessionStorage.getItem(key)==="1"?null:data);});
    s.on("game:policy-peek",(data:{cards:Policy[]})=>setPeek(data.cards));
    s.on("room:error",({message}:{message:string})=>{setNotice({type:"error",text:message});setBusy(false);if(roomTabRef.current&&!roomTabRef.current.closed){roomTabRef.current.close();roomTabRef.current=null;}});
    s.on("room:closed",({message}:{message:string})=>{reset();setNotice({type:"error",text:message});});
    const search=new URLSearchParams(window.location.search); const invite=search.get("room"); const encodedPathInvite=window.location.pathname.split("/").filter(Boolean).at(-1)??""; let pathInvite=""; try { pathInvite=decodeURIComponent(encodedPathInvite); } catch {} const roomInvite=invite??(pathInvite&&pathInvite!=="admin"&&pathInvite!=="play"&&pathInvite!=="account"?pathInvite:""); const isInvitePath=/^[a-z0-9]{5}$/i.test(pathInvite); setIsPlayRoute(window.location.pathname==="/play"||isInvitePath); setIsAccountRoute(window.location.pathname==="/account"); setIsRoomDisplay(search.get("display")==="1"); setRouteReady(true); if(roomInvite){setJoinOnly(true);setCode(roomInvite.trim().slice(0,5).toUpperCase());}
    return ()=>{unsubscribeAuth?.();s.disconnect();};
  },[]);

  useEffect(() => { if(!account||!firebaseAuth?.currentUser)return; void firebaseAuth.currentUser.getIdToken().then(idToken=>fetch(`${apiBase}/account/rooms`,{headers:{Authorization:`Bearer ${idToken}`}})).then(response=>response.ok?response.json():[]).then(setOwnedRooms).catch(()=>setOwnedRooms([])); },[account]);

  const me = room?.players.find(p=>p.id===playerId); const connected = room?.players.filter(p=>p.connected).length??0;
  const emit=(event:string,data:Record<string,unknown>={})=>socket?.emit(event,{code:room?.code,...data});
  const createRoom=()=>{roomTabRef.current=window.open("about:blank","_blank");sessionStorage.setItem("sho-name",name.trim());localStorage.setItem("sho-avatar",selectedAvatar);localStorage.setItem("sho-accessory",selectedAccessory);setBusy(true);socket?.emit("room:create",{name:name.trim(),roomName:roomName.trim(),avatar:selectedAvatar,accessory:selectedAccessory});};
  const joinRoom=()=>{sessionStorage.setItem("sho-name",name.trim());localStorage.setItem("sho-avatar",selectedAvatar);localStorage.setItem("sho-accessory",selectedAccessory);setBusy(true);socket?.emit("room:join",{code:code.trim(),name:name.trim(),playerId:sessionStorage.getItem("sho-player"),playerToken:sessionStorage.getItem("sho-player-token"),avatar:selectedAvatar,accessory:selectedAccessory});};
  const saveAppearance=()=>{sessionStorage.setItem("sho-name",name.trim());localStorage.setItem("sho-avatar",selectedAvatar);localStorage.setItem("sho-accessory",selectedAccessory);if(room)emit("player:customize",{name:name.trim(),avatar:selectedAvatar,accessory:selectedAccessory});setShowCustomizer(false);};
  const signOut=async()=>{if(firebaseAuth)await firebaseSignOut(firebaseAuth);socket?.disconnect();socket?.connect();setAccount(null);setOwnedRooms([]);};
  const dismissRole=()=>{if(room)sessionStorage.setItem(`sho-role-seen:${room.code}:${playerId}`,"1");setRoleStage(null);};
  const dismissMembership=()=>{if(room&&membership)sessionStorage.setItem(`sho-membership-seen:${room.code}:${membership.targetId}`,"1");setMembership(null);};
  const reset=()=>{if(room)emit(isRoomDisplay?"room:unwatch":"room:leave");setRoom(null);setRoleCard(null);setMembership(null);setRoleStage(null);setPlayerId("");if(!isRoomDisplay)["sho-player","sho-player-token","sho-code","sho-name"].forEach(key=>sessionStorage.removeItem(key));setIsAccountRoute(false);setIsPlayRoute(false);setIsRoomDisplay(false);window.history.replaceState({},"","/");};
  const openRoleEnvelope=()=>{setRoleStage("opening");window.setTimeout(()=>setRoleStage("card"),720);};
  const copyInvite=async()=>{if(!room)return;try{await navigator.clipboard.writeText(joinUrl);}catch{const el=document.createElement("textarea");el.value=joinUrl;document.body.appendChild(el);el.select();document.execCommand("copy");el.remove();}setCopied(true);setTimeout(()=>setCopied(false),1800);};
  const toggleFullscreen=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{setNotice({type:"error",text:"Не вдалося відкрити повноекранний режим у цьому браузері."});}};
  const sendChat=(event:React.FormEvent)=>{event.preventDefault();const text=chatText.trim();if(!text||!room)return;socket?.emit("chat:send",{code:room.code,text});setChatText("");};

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault(); setProfileBusy(true); setProfileMessage("");
    try {
      const user = firebaseAuth?.currentUser;
      if (!user) throw new Error("Увійди, щоб змінити дані профілю.");
      const targetName = profileName.trim(); const targetEmail = newEmail.trim();
      if (targetName.length < 2) throw new Error("Ім’я має містити щонайменше 2 символи.");
      const emailChanged = Boolean(targetEmail && targetEmail.toLowerCase() !== (user.email ?? "").toLowerCase());
      const passwordChanged = Boolean(newPassword);
      if (passwordChanged && (!/[A-ZА-ЯІЇЄҐ]/.test(newPassword) || !/[0-9]/.test(newPassword) || !/[^A-Za-zА-Яа-яІіЇїЄєҐґ0-9\s]/.test(newPassword) || newPassword.length < 6)) throw new Error("Новий пароль має містити від 6 символів, велику літеру, цифру та спеціальний знак.");
      if (passwordChanged && newPassword !== confirmNewPassword) throw new Error("Нові паролі не збігаються.");
      if ((emailChanged || passwordChanged) && !user.providerData.some(provider => provider.providerId === "password" || provider.providerId === "google.com")) throw new Error("Для зміни захищених даних спершу додай спосіб входу в налаштуваннях акаунта Google.");
      if (emailChanged || passwordChanged) {
        if (user.providerData.some(provider => provider.providerId === "password")) {
          if (!currentPassword) throw new Error("Введи поточний пароль для підтвердження змін.");
          await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? account?.email ?? "", currentPassword));
        } else {
          await reauthenticateWithPopup(user, new GoogleAuthProvider());
        }
      }
      if (targetName !== (account?.displayName ?? "")) await updateProfile(user, { displayName: targetName });
      const token = await user.getIdToken(true);
      if (targetName !== (account?.displayName ?? "")) {
        const response = await fetch(`${apiBase}/account/profile`, { method: "PATCH", headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` }, body: JSON.stringify({ displayName: targetName }) });
        const data = await response.json().catch(() => ({})); if (!response.ok) throw new Error(data.error ?? "Не вдалося зберегти ім’я.");
        setAccount(current => current ? { ...current, displayName: targetName } : current); setName(targetName.slice(0, 24));
      }
      if (emailChanged) { await verifyBeforeUpdateEmail(user, targetEmail, { url: `${window.location.origin}/account` }); setNewEmail(""); }
      if (passwordChanged) { await updatePassword(user, newPassword); setNewPassword(""); setConfirmNewPassword(""); }
      setCurrentPassword(""); setProfileMessage(emailChanged ? "Ім’я збережено. Перевір нову пошту й підтвердь її за посиланням у листі." : passwordChanged ? "Дані профілю та пароль оновлено." : "Ім’я профілю оновлено.");
    } catch (error) { setProfileMessage(error instanceof Error ? error.message : "Не вдалося оновити профіль."); }
    finally { setProfileBusy(false); }
  };

  if (!routeReady) return <main className="grid min-h-screen place-items-center bg-[#100e0d] text-[#b2a79b]">Завантаження…</main>;

  return <main className="min-h-screen w-full bg-[#100e0d] px-4 text-[#f3eee7] sm:px-7 lg:px-10">
    {(!room||room.status!=="lobby"||isAccountRoute)&&<header className="flex min-h-[76px] flex-wrap items-center justify-between gap-3 border-b border-[#493b36] py-3"><a href={account?"/account":"/"} className="text-xl font-black tracking-[.13em]">SECRET HITLER</a><nav className="flex flex-wrap items-center gap-4">{account?<><a href="/account" className="text-sm font-semibold text-[#d8c9b8]">Мій кабінет</a>{isAccountRoute&&<a href="#profile-settings" className="text-sm text-[#c5b9aa]">Налаштування</a>}<span className="max-w-48 truncate text-sm text-[#b2a79b]">{account.email}</span><button className="text-sm text-[#c5b9aa]" onClick={()=>void signOut()}>Вийти</button></>:<button className="text-sm font-semibold text-[#d8c9b8]" onClick={()=>setAuthOpen(true)}>Увійти / Реєстрація</button>}{!isAccountRoute&&<><a href="/privacy" className="text-sm text-[#c5b9aa]">Конфіденційність</a><button className="text-sm text-[#c5b9aa]" onClick={()=>setShowRules(true)}>Правила гри</button></>}</nav></header>}
    {!room||isAccountRoute?<>
      {!isPlayRoute&&!isAccountRoute&&<><section className="landing-hero relative isolate flex min-h-[78vh] w-full items-center overflow-hidden border-b border-[#493b36] bg-[#100e0d] px-5 py-16 sm:px-10 lg:min-h-[82vh] lg:px-16">
        <video className="landing-background-video absolute inset-0 z-[1] size-full object-cover" autoPlay muted playsInline poster="/landing-intro.jpg" onTimeUpdate={event=>{const video=event.currentTarget;if(video.duration&&video.duration-video.currentTime<=3)setLandingPosterRevealing(true);}} onEnded={()=>setLandingPosterRevealing(true)} onError={()=>setLandingPosterRevealing(true)}><source src={process.env.NEXT_PUBLIC_LANDING_VIDEO_URL || "/landing-intro.mp4"} type="video/mp4"/></video>
        <div className={`landing-poster absolute inset-0 z-[2] size-full ${landingPosterRevealing?"landing-poster-visible":""}`} aria-hidden="true"/>
        <div className="landing-scene absolute inset-0 z-0" aria-hidden="true"><svg className="landing-figures" viewBox="0 0 1200 760" preserveAspectRatio="xMidYMid slice"><defs><linearGradient id="street" x1="0" x2="0" y1="0" y2="1"><stop stopColor="#38312b"/><stop offset="1" stopColor="#090909"/></linearGradient></defs><path fill="url(#street)" d="M0 0h1200v760H0z"/><path fill="#151310" d="M0 0h290v760H0zM910 0h290v760H910z"/><path fill="#51463a" opacity=".2" d="M70 0h4v560h-4zM1120 0h5v560h-5zM0 173h220v5H0zM1000 214h200v5h-200z"/><path fill="#a98558" opacity=".28" d="M102 178h140v8H102zM1002 219h130v7h-130z"/><path fill="url(#street)" d="M270 0h660v760H270z"/><ellipse cx="790" cy="410" rx="230" ry="300" fill="#a98558" opacity=".32"/><path fill="#0a0908" d="m270 760 215-460h230l215 460z"/><path fill="#a9252d" opacity=".24" d="M540 300h120v460H540z"/><g className="approaching-figures" fill="#26211d"><path d="M424 760c8-166 22-284 48-320l25-32h72l27 35c22 42 37 162 42 317z"/><path d="M545 414h-90l8-32 22-14 52 2 25 13z"/><path d="M609 760c9-132 25-217 49-250l28-27h65l26 29c23 40 36 123 41 248z"/><path d="M680 491h-82l8-28 20-14 50 2 18 12z"/><path d="M272 760c8-118 18-192 39-226l25-24h56l24 29c18 36 27 108 32 221z"/><path d="M323 523h-71l7-26 18-12 43 2 14 11z"/></g><path fill="#b99a70" opacity=".3" d="M0 560h1200v4H0z"/></svg></div>
        <div className="landing-vignette pointer-events-none absolute inset-0 z-[3]" aria-hidden="true"/>
        <div className="relative z-10 max-w-3xl"><h1 className="max-w-3xl text-5xl font-black leading-[.92] tracking-[-.06em] sm:text-7xl lg:text-[7rem]">Кому ти<br/><span className="text-[#c63a40]">довіряєш?</span></h1><p className="mt-7 max-w-xl text-lg leading-8 text-[#d0c6bb] sm:text-xl">Секретні ролі, голосування та рішення, які змінюють хід гри. Збери компанію й дізнайся, хто грає на твоєму боці.</p><div className="mt-9 flex flex-wrap gap-3"><a href="/play" className="inline-flex min-h-14 items-center justify-between gap-10 bg-[#a9252d] px-6 font-bold text-white">Почати гру <span>↗</span></a><a href="#how-to-play" className="inline-flex min-h-14 items-center border border-[#75675d] bg-black/35 px-6 font-semibold text-[#f3eee7]">Як це працює</a></div></div>
        <div className="pointer-events-none absolute bottom-7 right-8 z-10 hidden text-right text-[10px] font-bold tracking-[.2em] text-[#d0c6bb]/70 lg:block">ТАЄМНІСТЬ · ПЕРЕКОНАННЯ · ВИБІР</div>
      </section>
      <section id="how-to-play" className="w-full border-b border-[#493b36] px-5 py-16 sm:px-10 lg:px-16 lg:py-24"><div className="grid gap-10 lg:grid-cols-[.85fr_1.15fr] lg:gap-20"><div><p className="text-xs font-bold tracking-[.16em] text-[#b52830]">ПРО ГРУ</p><h2 className="mt-4 text-4xl font-black leading-tight sm:text-6xl">Правда — це теж стратегія.</h2></div><div><p className="max-w-3xl text-lg leading-8 text-[#c4b9ae]">Secret Hitler — командна гра на дедукцію, блеф і дискусію. Кожен отримує приховану роль. Ліберали намагаються зупинити фашистів, а фашисти — провести свої закони, не викривши себе.</p><div className="mt-8 grid gap-6 border-t border-[#493b36] pt-6 sm:grid-cols-3"><article><span className="font-mono text-sm text-[#bd333b]">01</span><h3 className="mt-3 text-lg font-bold">Таємна роль</h3><p className="mt-2 text-sm leading-6 text-[#9f948a]">Твоя сторона відома лише тобі — інколи навіть союзники не знають усієї правди.</p></article><article><span className="font-mono text-sm text-[#bd333b]">02</span><h3 className="mt-3 text-lg font-bold">Вибори уряду</h3><p className="mt-2 text-sm leading-6 text-[#9f948a]">Президент пропонує канцлера. Компанія голосує, чи можна їм довірити владу.</p></article><article><span className="font-mono text-sm text-[#bd333b]">03</span><h3 className="mt-3 text-lg font-bold">Закони й наслідки</h3><p className="mt-2 text-sm leading-6 text-[#9f948a]">Обговорюй рішення, аналізуй поведінку та змінюй хід партії кожним голосом.</p></article></div></div></div></section>
      </>}
      {isAccountRoute ? <section className="mx-auto grid min-h-[78vh] w-full max-w-6xl content-center gap-8 px-5 py-12 sm:px-10">
        <div><p className="text-xs font-bold tracking-[.16em] text-[#b52830]">ОСОБИСТИЙ КАБІНЕТ</p><h1 className="mt-3 text-4xl font-black sm:text-6xl">{account ? "Створи свою кімнату." : "Увійди до кабінету."}</h1><p className="mt-3 max-w-2xl text-[#a99d91]">{account ? "Керуй партіями та налаштуваннями свого акаунта." : "Кімнати й налаштування доступні лише після входу."}</p></div>
        {accountLoading ? <p className="text-[#a99d91]">Перевіряю вхід…</p> : account ? <div className="grid gap-6 lg:grid-cols-2">
          {room&&isAccountRoute&&account&&ownedRooms.some(item=>item.code===room.code)&&<section className="border border-[#493b36] bg-[#171412] p-5 sm:p-8 lg:col-span-2"><p className="m-0 text-xs font-bold tracking-[.18em] text-[#c43840]">КЕРУВАННЯ КІМНАТОЮ</p><h2 className="mt-2 text-2xl font-bold">{room.name} · {room.code}</h2><p className="mt-2 text-sm text-[#b2a79b]">{connected} учасників онлайн. Почати гру можна тут, з акаунта організатора.</p>{room.status==="lobby"?<button className={`${primary} mt-4 w-full`} disabled={connected<5} onClick={()=>socket?.emit("game:start-owned",{code:room.code})}>{connected<5?`Ще ${5-connected} гравців до початку`:"Роздати ролі й почати гру"}<span className="float-right">↗</span></button>:<p className="mt-4 border-t border-[#493b36] pt-4 text-sm text-[#d8c9b8]">{room.status==="game"?"Партія вже триває.":"Партію завершено."}</p>}</section>}<section className="border border-[#493b36] bg-[#171412] p-5 sm:p-8"><h2 className="m-0 text-2xl font-bold">Створення кімнати</h2><p className="mb-5 mt-2 text-sm text-[#b2a79b]">Ти станеш організатором і зможеш надіслати друзям код та посилання.</p><label className="mb-2 mt-5 block text-xs font-bold tracking-[.13em] text-[#b2a79b]">НАЗВА КІМНАТИ</label><input className="h-14 w-full border border-[#493b36] bg-[#100e0d] px-4 text-lg outline-none focus:border-[#a9252d]" placeholder="Наприклад, Вечірня партія" maxLength={60} value={roomName} onChange={e=>setRoomName(e.target.value)}/><button className={`${primary} mt-3 flex w-full items-center justify-between text-left`} disabled={busy||roomName.trim().length<2} onClick={createRoom}>{busy?"Створюємо…":"Створити кімнату"}<span>↗</span></button>{notice&&<p className="mt-3 text-sm text-[#dd7474]">{notice.text}</p>}<div className="mt-8 border-t border-[#493b36] pt-5"><h3 className="text-lg font-bold">Мої кімнати</h3>{ownedRooms.length? <div className="mt-2 divide-y divide-[#342c28]">{ownedRooms.map(item=><div key={item.code} className="flex flex-wrap items-center justify-between gap-3 py-3"><span className="min-w-40 flex-1"><strong className="block">{item.name}</strong><small className="text-[#8f8377]">Код {item.code} · {item.connected}/{item.players} онлайн</small></span><div className="flex flex-wrap items-center gap-2"><a href={`/${item.code}`} className="px-3 py-2 text-sm text-[#d5bba0]">Відкрити кімнату ↗</a>{item.status==="lobby"?<button disabled={item.connected<5} onClick={()=>socket?.emit("game:start-owned",{code:item.code})} className={`${primary} min-h-10 px-3 text-xs`}>{item.connected<5?`Ще ${5-item.connected} гравців до старту`:"Почати гру"}</button>:<span className="border border-[#493b36] px-3 py-2 text-xs text-[#b2a79b]">{item.status==="game"?"Гра триває":"Завершено"}</span>}</div></div>)}</div>:<p className="mt-2 text-sm text-[#8f8377]">Ще немає кімнат. Створи першу й надішли друзям запрошення.</p>}</div></section>
          <section id="profile-settings" className="scroll-mt-6 border border-[#493b36] bg-[#171412] p-5 sm:p-8"><h2 className="m-0 text-2xl font-bold">Профіль і безпека</h2><p className="mb-5 mt-2 text-sm text-[#b2a79b]">Змінюй ім’я, адресу пошти або пароль. Нова пошта запрацює після підтвердження з листа.</p><form onSubmit={event=>void saveProfile(event)} className="space-y-4"><label className="block text-sm text-[#bdb2a7]">Ім’я профілю<input required minLength={2} maxLength={60} autoComplete="name" value={profileName} onChange={event=>setProfileName(event.target.value)} className="mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-white outline-none focus:border-[#a9252d]"/></label><label className="block text-sm text-[#bdb2a7]">Поточна пошта<input readOnly value={account.email} className="mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-[#91867b]"/></label><label className="block text-sm text-[#bdb2a7]">Нова пошта<input type="email" autoComplete="email" placeholder="Залиш порожнім, якщо не змінюєш" value={newEmail} onChange={event=>setNewEmail(event.target.value)} className="mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-white outline-none focus:border-[#a9252d]"/></label>{firebaseAuth?.currentUser?.providerData.some(provider=>provider.providerId==="password")&&<><label className="block text-sm text-[#bdb2a7]">Поточний пароль<input type="password" autoComplete="current-password" value={currentPassword} onChange={event=>setCurrentPassword(event.target.value)} className="mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-white outline-none focus:border-[#a9252d]"/></label><label className="block text-sm text-[#bdb2a7]">Новий пароль<input type="password" minLength={6} autoComplete="new-password" placeholder="Не змінювати — залиш порожнім" value={newPassword} onChange={event=>setNewPassword(event.target.value)} className="mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-white outline-none focus:border-[#a9252d]"/></label>{newPassword&&<ul className="grid gap-1 text-xs text-[#8f8377] sm:grid-cols-2"><li className={newPassword.length>=6?"text-[#a9c7a4]":""}>{newPassword.length>=6?"✓":"○"} Від 6 символів</li><li className={/[A-ZА-ЯІЇЄҐ]/.test(newPassword)?"text-[#a9c7a4]":""}>{/[A-ZА-ЯІЇЄҐ]/.test(newPassword)?"✓":"○"} Велика літера</li><li className={/[0-9]/.test(newPassword)?"text-[#a9c7a4]":""}>{/[0-9]/.test(newPassword)?"✓":"○"} Цифра</li><li className={/[^A-Za-zА-Яа-яІіЇїЄєҐґ0-9\s]/.test(newPassword)?"text-[#a9c7a4]":""}>{/[^A-Za-zА-Яа-яІіЇїЄєҐґ0-9\s]/.test(newPassword)?"✓":"○"} Спеціальний знак</li></ul>}<label className="block text-sm text-[#bdb2a7]">Повтори новий пароль<input type="password" autoComplete="new-password" value={confirmNewPassword} onChange={event=>setConfirmNewPassword(event.target.value)} className="mt-1 h-12 w-full border border-[#493b36] bg-[#100e0d] px-3 text-white outline-none focus:border-[#a9252d]"/></label></>}{firebaseAuth?.currentUser&&!firebaseAuth.currentUser.providerData.some(provider=>provider.providerId==="password")&&<p className="text-xs leading-5 text-[#8f8377]">Цей акаунт використовує Google. Для зміни пошти підтверди особу у вікні Google; окремого пароля для нього немає.</p>}<button disabled={profileBusy||profileName.trim().length<2||(Boolean(newPassword)&&newPassword!==confirmNewPassword)} className={primary}>{profileBusy?"Зберігаю…":"Зберегти налаштування"}</button>{profileMessage&&<p role="status" className="text-sm leading-6 text-[#d8c9b8]">{profileMessage}</p>}</form></section>
        </div> : <div className="border border-[#493b36] bg-[#171412] p-6"><p className="text-[#c4b9ae]">Щоб керувати кімнатами й профілем, увійди у свій акаунт.</p><button className={`${primary} mt-4 w-full`} onClick={()=>setAuthOpen(true)}>Увійти / Зареєструватися</button></div>}
      </section>:!isPlayRoute?<section id="play" className="grid w-full gap-10 border-b border-[#493b36] px-5 py-16 sm:px-10 lg:grid-cols-2 lg:items-center lg:px-16 lg:py-20"><div><p className="text-xs font-bold tracking-[.16em] text-[#b52830]">ТВОЯ НАСТУПНА ПАРТІЯ</p><h2 className="mt-4 max-w-2xl text-4xl font-black leading-tight sm:text-6xl">Збери друзів. Перевір довіру.</h2><p className="mt-5 max-w-xl leading-7 text-[#a99d91]">Приєднуйся за кодом організатора або персональним посиланням. Щоб створити власну кімнату, увійди й відкрий особистий кабінет.</p><p className="mt-5 text-sm text-[#8f8377]">Від 5 гравців · без встановлення · українською</p><a href="/play" className="mt-6 inline-flex min-h-14 items-center justify-between gap-8 bg-[#a9252d] px-6 font-bold text-white">Приєднатися за кодом <span>↗</span></a></div><div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-1"><article className="border-l-2 border-[#a9252d] pl-4"><strong>Таємні ролі</strong><p className="mb-0 mt-1 text-sm text-[#a99d91]">Отримай приховану сторону й вирішуй, кому вірити.</p></article><article className="border-l-2 border-[#a9252d] pl-4"><strong>Голосування наживо</strong><p className="mb-0 mt-1 text-sm text-[#a99d91]">Обирайте уряд і стежте за рішеннями всієї компанії.</p></article><article className="border-l-2 border-[#a9252d] pl-4"><strong>Одна кімната — одне посилання</strong><p className="mb-0 mt-1 text-sm text-[#a99d91]">Організатор надсилає коротке унікальне запрошення.</p></article><p className="mt-2 text-sm text-[#8f8377]">Організатор створює кімнату у своєму кабінеті та ділиться унікальним посиланням.</p></div></section>:<section id="play" className="flex min-h-[76vh] w-full items-center justify-center px-5 py-12 sm:px-10">
        <div className="w-full max-w-xl">
          <div className="mb-8 text-center"><p className="text-xs font-bold tracking-[.2em] text-[#b52830]">SECRET HITLER / ВХІД ДО КІМНАТИ</p><h2 className="mt-4 text-4xl font-black sm:text-6xl">Доєднатися до гри</h2><p className="mx-auto mt-4 max-w-md leading-7 text-[#a99d91]">Введи код кімнати, який надіслав організатор, або відкрий посилання-запрошення.</p></div>
          <div className="border border-[#493b36] bg-[#171412] p-5 sm:p-8"><label className="mb-2 block text-xs font-bold tracking-[.13em] text-[#b2a79b]">ТВОЄ ІМ’Я ЗА СТОЛОМ</label><input className="h-14 w-full border border-[#493b36] bg-[#100e0d] px-4 text-lg outline-none focus:border-[#a9252d]" placeholder="Наприклад, Алекс" maxLength={24} value={name} onChange={e=>setName(e.target.value)}/>
            <div className="my-5 flex items-center gap-3 text-xs font-bold tracking-[.12em] text-[#a99d91]"><span className="h-px flex-1 bg-[#493b36]"/>КОД ДОСТУПУ<span className="h-px flex-1 bg-[#493b36]"/></div>
            <label className="mb-2 block text-xs font-bold tracking-[.13em] text-[#b2a79b]">КОД КІМНАТИ</label><input className="h-20 w-full border border-[#493b36] bg-[#100e0d] px-4 text-center font-mono text-4xl font-black tracking-[.22em] outline-none focus:border-[#a9252d]" maxLength={5} placeholder="A7K2Q" value={code} onChange={e=>{const raw=e.target.value.trim();const match=raw.match(/^https?:\/\/[^/]+\/([a-z0-9]{5})\/?$/i);setCode((match?.[1]??raw).replace(/[^a-z0-9]/gi,"").slice(0,5).toUpperCase());}}/>
            <button className={`${joinOnly?primary:button} mt-3 min-h-14 w-full`} disabled={busy||name.trim().length<2||code.length!==5} onClick={joinRoom}>{busy?"Підключаємо…":"Увійти до кімнати"}<span className="float-right">↗</span></button>
            {notice&&<p className={`mt-3 text-sm ${notice.type==="error"?"text-[#dd7474]":"text-[#ddd2c4]"}`}>{notice.text}</p>}
            <p className="mb-0 mt-5 text-center text-xs text-[#8f8377]">Запрошення за посиланням автоматично підставляє код кімнати.</p>
          </div>
        </div>
      </section>}
      {!isAccountRoute&&(!room||room.status!=="lobby")&&<footer className="flex flex-wrap justify-between gap-3 border-t border-[#493b36] px-5 py-6 text-xs text-[#8f8377] sm:px-10 lg:px-16"><span>SECRET HITLER ONLINE</span><span>Стратегія, дедукція й розмова за одним столом.</span></footer>}
    </>:<section className="w-full py-10 sm:py-14">
      {room.status!=="lobby"&&<div className="mb-8 flex flex-wrap items-end justify-between gap-5"><div><p className="text-xs font-bold tracking-[.18em] text-[#c43840]">{room.name??(room.status==="finished"?"ГРУ ЗАВЕРШЕНО":"ТАЄМНА ГРА")}</p><h1 className="mt-3 text-5xl font-black tracking-[-.04em] sm:text-7xl">{room.status==="finished"?"Партія завершена.":"Політична арена."}</h1><p className="mt-3 text-base text-[#b2a79b]">{room.message??""}</p></div><div className="flex gap-2">{room.status==="game"&&roleCard&&roleStage===null&&<button className={button} onClick={()=>setRoleStage("envelope")}>Моя роль</button>}</div></div>}
      {notice&&<p className="mb-4 text-sm text-[#dd7474]">{notice.text}</p>}
{room.status==="lobby"?((me?.isHost||isRoomDisplay)?(isRoomDisplay?<div className="mx-auto w-full max-w-7xl space-y-8 px-1 py-4 sm:space-y-10 sm:px-4">
        <div className="flex items-center justify-between border-b border-[#493b36] pb-4"><div><p className="m-0 text-xs font-bold tracking-[.22em] text-[#c43840]">SECRET HITLER</p><p className="mb-0 mt-1 text-xs tracking-[.13em] text-[#8f8377]">КІМНАТА · {room.name}</p></div><div className="flex items-center gap-4 text-sm text-[#d8c9b8]"><span className="flex items-center gap-2"><span className="size-2 rounded-full bg-[#a9252d]"/><strong>{connected}</strong><span className="text-[#8f8377]">у кімнаті</span></span><button type="button" onClick={()=>void toggleFullscreen()} className="grid size-10 place-items-center border border-[#493b36] text-xl transition hover:border-[#c8ad8b] hover:text-[#f1dfbd]" aria-label={isFullscreen?"Вийти з повного екрана":"На весь екран"} title={isFullscreen?"Вийти з повного екрана":"На весь екран"}>{isFullscreen?"⤢":"⛶"}</button></div></div>
        <div className="grid grid-cols-1 gap-5 border border-[#493b36] bg-[linear-gradient(115deg,#1c1715_0%,#211a18_62%,#2b1a1a_100%)] p-5 shadow-[0_22px_80px_rgba(0,0,0,.25)] sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-8 lg:p-10">
          <div className="flex h-full flex-col justify-center"><p className="m-0 text-xs font-bold tracking-[.2em] text-[#b2a79b]">ПРИЄДНУЙСЯ ДО ГРИ ЗА ПОСИЛАННЯМ</p><a className="mt-2 w-fit break-all text-base text-[#e2c7a9] underline decoration-[#75675d] underline-offset-4 sm:text-xl" href={joinUrl} target="_blank" rel="noreferrer">{joinUrl.replace(/^https?:\/\//,"")}</a><button className="mt-3 w-fit border border-[#5a4942] px-3 py-2 text-xs font-semibold" onClick={copyInvite}>{copied?"Скопійовано":"Копіювати посилання"}</button><p className="mb-0 mt-7 text-xs font-bold tracking-[.2em] text-[#b2a79b]">КОД КІМНАТИ</p><strong className="mt-1 font-mono text-6xl font-black tracking-[.2em] text-[#f1dfbd] sm:text-8xl">{room.code}</strong></div>
          <button className="sh-qr-button justify-self-center border border-[#796451] bg-[#eee5d4] p-3 sm:p-4" onClick={()=>setQrExpanded(true)} aria-label="Збільшити QR-код"><QRCodeSVG value={joinUrl} size={220} bgColor="#eee5d4" fgColor="#171311"/><small className="!text-[#332a22]">Натисни, щоб збільшити</small></button>
        </div>
        <section className="min-h-[24vh] border-t border-[#493b36] pt-6"><div className="mb-5 flex items-end justify-between"><div><p className="m-0 text-xs font-bold tracking-[.2em] text-[#c43840]">ЗА ІГРОВИМ СТОЛОМ</p><h2 className="mb-0 mt-2 text-2xl font-bold sm:text-3xl">Гравці</h2></div><span className="font-mono text-lg text-[#b2a79b]">{room.players.length}</span></div><div className="flex flex-wrap gap-3">{room.players.map(p=><div key={p.id} className="flex min-w-48 items-center gap-3 border border-[#493b36] bg-[#1a1715] px-4 py-3"><PlayerPortrait name={p.name} avatar={p.avatar} accessory={p.accessory}/><strong className="truncate text-base">{p.name}</strong></div>)}</div><div className="mt-8 border-t border-[#342c28] pt-5 text-center">{room.players.length===0&&<><p className="m-0 text-xs font-bold tracking-[.22em] text-[#b2a79b]">КІМНАТА ВІДКРИТА</p><p className="mb-0 mt-2 text-3xl font-black tracking-[-.03em] sm:text-5xl">Чекаємо на учасників</p></>}<button className={`${primary} mt-6 min-h-12 px-6`} disabled={connected<5} onClick={()=>socket?.emit("game:start-owned",{code:room.code})}>{connected<5?`Ще ${5-connected} гравців до старту`:"Почати гру"}<span className="ml-5">↗</span></button></div></section>
      </div>:<div className="space-y-4">
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-4">
          <aside className={`${panel} flex min-h-full flex-col justify-center`}>
            <p className="m-0 text-xs font-bold tracking-[.18em] text-[#b2a79b]">КОД КІМНАТИ</p>
            <strong className="mt-2 font-mono text-5xl font-black tracking-[.18em] text-[#f1dfbd] sm:text-6xl">{room.code}</strong>
            <p className="mb-2 mt-5 text-xs font-bold tracking-[.16em] text-[#b2a79b]">ПОСИЛАННЯ НА КІМНАТУ</p>
            <div className="flex flex-wrap items-center gap-3">
              <a className="break-all text-sm text-[#e2c7a9] underline decoration-[#75675d] underline-offset-4" href={joinUrl} target="_blank" rel="noreferrer">{joinUrl.replace(/^https?:\/\//,"")}</a>
              <button className="min-h-10 border border-[#5a4942] px-3 text-xs font-semibold" onClick={copyInvite}>{copied?"Скопійовано":"Копіювати"}</button>
            </div>
          </aside>
          <aside className={`${panel} flex flex-col items-center p-4 text-center`}>
            <button className="sh-qr-button" onClick={()=>setQrExpanded(true)} aria-label="Збільшити QR-код"><span className="bg-[#eee5d4] p-2"><QRCodeSVG value={joinUrl} size={148} bgColor="#eee5d4" fgColor="#171311"/></span><small>Збільшити QR</small></button>
          </aside>
        </div>
        <section className={panel}>
          <div className="mb-4 flex items-center justify-between border-b border-[#493b36] pb-3"><h2 className="m-0 text-lg font-bold">Учасники</h2><span className="font-mono text-sm text-[#b2a79b]">{room.players.length}</span></div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">{room.players.map(p=><div key={p.id} className="flex min-h-16 items-center gap-3 border border-[#493b36] bg-[#211c19] px-3 py-2"><PlayerPortrait name={p.name} avatar={p.avatar} accessory={p.accessory}/><strong className="truncate text-base">{p.name}</strong></div>)}</div>
        </section>
        {!isRoomDisplay&&<div className="flex flex-wrap items-center gap-3"><a target="_blank" rel="noreferrer" href="/account" className={button}>Керувати запуском у кабінеті ↗</a><button className={button} onClick={reset}>Вийти з кімнати</button></div>}
      </div>):<div className="relative mx-auto flex min-h-[62vh] w-full max-w-3xl flex-col items-center justify-center px-5 py-12 text-center"><button className="absolute right-0 top-0 px-2 py-1 text-xs text-[#8f8377] hover:text-[#f3eee7]" onClick={reset}>Вийти</button><PlayerPortrait name={me?.name??name??"Гравець"} avatar={me?.avatar??selectedAvatar} accessory={me?.accessory??selectedAccessory} large/><h2 className="mt-6 text-4xl font-black sm:text-6xl">{me?.name??name??"Гравець"}</h2><button className={`${button} mt-7`} onClick={()=>setShowCustomizer(true)}>Змінити образ</button></div>):<>
      {room.status==="game"&&<GameMusic/>}<PolicyBoard room={room}/><div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]"><div className={panel}><div className="mb-4 flex justify-between"><h2 className="m-0 text-2xl font-bold">Гравці за столом</h2><span className="text-sm text-[#a99d91]">{room.players.filter(p=>p.isAlive).length} у грі</span></div><div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">{room.players.map(p=><div key={p.id} className={`border p-3 ${p.isAlive?"border-[#493b36] bg-[#211c19]":"border-[#332d29] bg-[#151312] opacity-40 line-through"}`}><div className="flex items-center justify-between"><span className="font-bold">{p.name}</span>{p.id===room.presidentId&&<span className="text-xs text-[#ddc18e]">ПРЕЗИДЕНТ</span>}{p.id===room.chancellorId&&<span className="text-xs text-[#d3d0c8]">КАНЦЛЕР</span>}</div>{p.id===room.proposedChancellorId&&<small className="text-[#b2a79b]">Кандидат у канцлери</small>}{!p.connected&&<small className="block text-[#8f8377]">не в мережі</small>}</div>)}</div></div><div className={panel}><div className="flex items-center justify-between"><h2 className="m-0 text-2xl font-bold">Хід гри</h2><button className="text-sm text-[#b2a79b]" onClick={()=>setShowRules(true)}>Правила</button></div><GameActions room={room} meId={playerId} role={roleCard} hand={hand} vetoRequest={vetoRequest} peek={peek} emit={emit}/></div></div>
      {room.status==="finished"&&<button className={`${button} mt-5`} onClick={reset}>Повернутися на головну</button>}
      </>}
      {room.status!=="lobby"&&<section className={`${panel} mt-5`}><h2 className="m-0 text-2xl font-bold">Чат кімнати</h2><p className="mt-1 text-sm text-[#a99d91]">Повторні повідомлення з образами блокуються; правила чату пояснені в політиці.</p>{room.status==="game"&&playerId&&<VoiceChat socket={socket} roomCode={room.code} players={room.players} playerId={playerId}/>}<div aria-live="polite" className="mt-4 max-h-64 min-h-24 space-y-2 overflow-y-auto border-y border-[#342c28] py-3">{chatMessages.length===0?<p className="text-sm text-[#8f8377]">Повідомлень поки немає.</p>:chatMessages.map(message=><p key={message.id} className="m-0 break-words text-sm"><strong>{message.playerName}: </strong>{message.text}</p>)}</div><form onSubmit={sendChat} className="mt-3 flex gap-2 max-sm:flex-col"><input value={chatText} onChange={event=>setChatText(event.target.value)} maxLength={500} placeholder="Напиши повідомлення" className="h-12 min-w-0 flex-1 border border-[#493b36] bg-[#100e0d] px-3"/><button disabled={!chatText.trim()} className={button}>Надіслати</button></form></section>}
    </section>}
    {showCustomizer&&<div className="fixed inset-0 z-40 grid place-items-center bg-black/80 p-4" onMouseDown={event=>{if(event.target===event.currentTarget)setShowCustomizer(false);}}><section className="max-h-[90vh] w-full max-w-3xl overflow-y-auto border border-[#5a4942] bg-[#171412] p-5 sm:p-8"><div className="flex items-start justify-between gap-4"><div><p className="m-0 text-xs font-bold tracking-[.18em] text-[#c43840]">ТВІЙ ОБРАЗ ЗА СТОЛОМ</p><h2 className="mb-0 mt-2 text-3xl font-black">Налаштуй персонажа</h2></div><button className={button} onClick={()=>setShowCustomizer(false)}>Закрити</button></div><div className="my-5 flex flex-col items-center border-y border-[#493b36] py-5"><PlayerPortrait name={name||"Гравець"} avatar={selectedAvatar} accessory={selectedAccessory} large/><input className="mt-4 h-12 w-full max-w-sm border border-[#493b36] bg-[#100e0d] px-4 text-center text-lg outline-none focus:border-[#a9252d]" aria-label="Ім’я гравця" maxLength={24} value={name} onChange={event=>setName(event.target.value)} /></div><h3 className="text-sm font-bold tracking-[.14em] text-[#b2a79b]">ОБЕРИ ПЕРСОНАЖА</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{avatarOptions.map(option=><button key={option.id} onClick={()=>setSelectedAvatar(option.id)} className={`flex items-center gap-3 border p-3 text-left ${selectedAvatar===option.id?"border-[#b52830] bg-[#2a211e]":"border-[#493b36] bg-[#1a1715]"}`}><span className="grid size-11 place-items-center border border-[#5a4942] bg-[#211c19] text-2xl text-[#dfc99f]">{option.mark}</span><span><strong className="block">{option.name}</strong><small className="text-[#8f8377]">Образ</small></span></button>)}</div><h3 className="mt-6 text-sm font-bold tracking-[.14em] text-[#b2a79b]">ДОДАЙ АКСЕСУАР</h3><div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{accessoryOptions.map(option=><button key={option.id} onClick={()=>setSelectedAccessory(option.id)} className={`flex items-center gap-3 border p-3 text-left ${selectedAccessory===option.id?"border-[#b52830] bg-[#2a211e]":"border-[#493b36] bg-[#1a1715]"}`}><span className="grid size-10 place-items-center border border-[#5a4942] text-xl text-[#dfc99f]">{option.mark}</span><strong>{option.name}</strong></button>)}</div><button className={`${primary} mt-6 w-full`} disabled={name.trim().length<2} onClick={saveAppearance}>Зберегти образ</button></section></div>}
    {qrExpanded&&room&&<button className="fixed inset-0 z-50 grid place-items-center bg-black/90 p-5" onClick={()=>setQrExpanded(false)} aria-label="Закрити збільшений QR-код"><span className="border border-[#796451] bg-[#eee5d4] p-4 shadow-2xl sm:p-7"><QRCodeSVG value={joinUrl} size={Math.min(440,typeof window!=="undefined"?window.innerWidth-72:360)} bgColor="#eee5d4" fgColor="#171311"/><small className="mt-3 block text-center font-sans text-sm text-[#211d18]">{room.code} · Натисни, щоб закрити</small></span></button>}
    {roleStage&&roleCard&&<div className="fixed inset-0 z-50 grid place-items-center bg-[#0b0909]/95 p-5"><div className="flex w-full max-w-xl flex-col items-center text-center"><p className="mb-7 text-xs font-bold tracking-[.22em] text-[#d4bb91]">СЕКРЕТНЕ ПОВІДОМЛЕННЯ</p>{roleStage==="card"?<SecretRoleCard card={roleCard} onDismiss={dismissRole}/>:<RoleEnvelope opening={roleStage==="opening"} onOpen={roleStage==="envelope"?openRoleEnvelope:()=>{}}/>}<p className="mt-6 text-sm text-[#a99d91]">{roleStage==="envelope"?"Натисни на конверт, щоб побачити свою роль.":roleStage==="opening"?"Конверт відкривається…":"Натисни на картку, коли будеш готовий сховати її."}</p></div></div>}
    {membership&&<div className="fixed inset-0 z-50 grid place-items-center bg-[#0b0909]/95 p-5"><div className="flex w-full max-w-xl flex-col items-center text-center"><p className="mb-7 text-xs font-bold tracking-[.22em] text-[#d4bb91]">ПРИВАТНА ПЕРЕВІРКА</p><MembershipCard card={membership} onDismiss={dismissMembership}/></div></div>}
    {showRules&&<div className="fixed inset-0 z-40 grid place-items-center bg-black/75 p-4" onMouseDown={e=>{if(e.target===e.currentTarget)setShowRules(false);}}><section className="max-h-[88vh] w-full max-w-3xl overflow-y-auto border border-[#5a4942] bg-[#171412] p-6 sm:p-9"><div className="flex justify-between"><h2 className="text-3xl font-black">Правила гри</h2><button className={button} onClick={()=>setShowRules(false)}>Закрити</button></div><RulesText/></section></div>}
    <AuthDialog open={authOpen} onClose={()=>setAuthOpen(false)} onSuccess={()=>{socket?.disconnect();socket?.connect();setNotice({type:"success",text:"Вхід успішний."});if(window.location.pathname==="/"){window.history.replaceState({},"","/account");setIsAccountRoute(true);setIsPlayRoute(false);}}}/>
  </main>;
}

type VoicePeer = { pc: RTCPeerConnection; polite: boolean; makingOffer: boolean; pendingCandidates: RTCIceCandidateInit[] };

function VoiceChat({socket,roomCode,players,playerId}:{socket:Socket|null;roomCode:string;players:PublicPlayer[];playerId:string}) {
  const [micEnabled,setMicEnabled]=useState(false); const [voiceError,setVoiceError]=useState(""); const [remoteStreams,setRemoteStreams]=useState<Record<string,MediaStream>>({});
  const peers=useRef(new Map<string,VoicePeer>()); const localStream=useRef<MediaStream|null>(null); const playersRef=useRef(players); const ensurePeerRef=useRef<((id:string)=>VoicePeer|null)|null>(null);
  playersRef.current=players;
  useEffect(()=>{
    if(!socket||!playerId)return;
    let active=true;
    const ensurePeer=(remoteId:string):VoicePeer|null=>{
      const existing=peers.current.get(remoteId); if(existing)return existing;
      if(!playersRef.current.some(player=>player.id===remoteId&&player.connected))return null;
      const pc=new RTCPeerConnection({iceServers:[{urls:"stun:stun.l.google.com:19302"},{urls:"stun:stun1.l.google.com:19302"}]});
      const peer:VoicePeer={pc,polite:playerId.localeCompare(remoteId)>0,makingOffer:false,pendingCandidates:[]}; peers.current.set(remoteId,peer);
      const stream=localStream.current; if(stream)stream.getAudioTracks().forEach(track=>pc.addTrack(track,stream));
      pc.ontrack=event=>{const remote=event.streams[0]??new MediaStream([event.track]);if(active)setRemoteStreams(current=>({...current,[remoteId]:remote}));};
      pc.onicecandidate=event=>{if(event.candidate)socket.emit("voice:signal",{code:roomCode,to:remoteId,candidate:event.candidate.toJSON()});};
      pc.onnegotiationneeded=async()=>{try{if(pc.signalingState!=="stable")return;peer.makingOffer=true;await pc.setLocalDescription(await pc.createOffer());if(pc.localDescription)socket.emit("voice:signal",{code:roomCode,to:remoteId,description:pc.localDescription.toJSON()});}catch{}finally{peer.makingOffer=false;}};
      pc.onconnectionstatechange=()=>{if(pc.connectionState==="failed"&&active)setVoiceError("З’єднання з одним з учасників не вдалося. Спробуй вимкнути й увімкнути мікрофон.");};
      return peer;
    };
    ensurePeerRef.current=ensurePeer;
    const onSignal=async({from,description,candidate}:{from:string;description?:RTCSessionDescriptionInit;candidate?:RTCIceCandidateInit})=>{
      const peer=ensurePeer(from); if(!peer)return; const {pc,polite}=peer;
      try{
        if(candidate){if(pc.remoteDescription)await pc.addIceCandidate(candidate);else peer.pendingCandidates.push(candidate);}
        if(!description)return;
        const collision=description.type==="offer"&&(peer.makingOffer||pc.signalingState!=="stable"); if(collision&&!polite)return;
        if(collision)await pc.setLocalDescription({type:"rollback"});
        await pc.setRemoteDescription(description);
        for(const pending of peer.pendingCandidates.splice(0))await pc.addIceCandidate(pending);
        if(description.type==="offer"){await pc.setLocalDescription(await pc.createAnswer());if(pc.localDescription)socket.emit("voice:signal",{code:roomCode,to:from,description:pc.localDescription.toJSON()});}
      }catch{setVoiceError("Не вдалося встановити голосове з’єднання. Перевір мережу й спробуй ще раз.");}
    };
    socket.on("voice:signal",onSignal);
    return()=>{active=false;socket.off("voice:signal",onSignal);ensurePeerRef.current=null;peers.current.forEach(({pc})=>pc.close());peers.current.clear();localStream.current?.getTracks().forEach(track=>track.stop());localStream.current=null;setMicEnabled(false);setRemoteStreams({});};
  },[socket,roomCode,playerId]);
  const toggleMic=async()=>{
    setVoiceError("");
    if(!socket||!playerId){setVoiceError("Голосовий чат доступний лише учасникам гри.");return;}
    if(localStream.current){const nextEnabled=!micEnabled;localStream.current.getAudioTracks().forEach(track=>track.enabled=nextEnabled);setMicEnabled(nextEnabled);return;}
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error("Браузер не підтримує мікрофон.");
      const stream=await navigator.mediaDevices.getUserMedia({audio:{echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false}); localStream.current=stream;
      playersRef.current.filter(player=>player.id!==playerId&&player.connected).forEach(player=>ensurePeerRef.current?.(player.id)?.pc.addTrack(stream.getAudioTracks()[0],stream));
      setMicEnabled(true);
    }catch(error){setVoiceError(await voicePermissionMessage(error));}
  };
  return <div className="mt-5 border border-[#493b36] bg-[#151312] p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="m-0 text-base font-bold">Голосовий чат</h3><p className="mb-0 mt-1 text-xs text-[#8f8377]">Мікрофон вимкнений, доки ти його не ввімкнеш.</p></div><button type="button" aria-pressed={micEnabled} disabled={!playerId} onClick={()=>void toggleMic()} className={`${micEnabled?button:primary} min-h-11 px-4`}>{micEnabled?"Вимкнути мікрофон":"Увімкнути мікрофон"}</button></div>{voiceError&&<p role="status" className="mb-0 mt-3 text-sm text-[#dd7474]">{voiceError}</p>}{Object.entries(remoteStreams).map(([id,stream])=><RemoteVoiceAudio key={id} stream={stream}/>)}</div>;
}

function RemoteVoiceAudio({stream}:{stream:MediaStream}) { const audio=useRef<HTMLAudioElement>(null); useEffect(()=>{const element=audio.current;if(!element)return;element.srcObject=stream;void element.play().catch(()=>undefined);},[stream]);return <audio ref={audio} autoPlay playsInline className="hidden"/>; }

async function voicePermissionMessage(error:unknown) {
  const name=error instanceof DOMException?error.name:"";
  if(name==="NotAllowedError"||name==="SecurityError"){
    const permission=await navigator.permissions?.query({name:"microphone" as PermissionName}).then(result=>result.state).catch(()=>"unknown" as PermissionState)??"unknown";
    if(permission==="granted")return "Chrome показує дозвіл сайту як увімкнений, але мікрофон не відкрився. Повністю закрий Chrome (⌘Q) і відкрий знову. Також перевір Системні параметри → Звук → Вхід, що вибрано потрібний мікрофон, і закрий програми, які можуть його використовувати.";
    if(permission==="denied")return "Для цього сайту Chrome бачить заборону на мікрофон. Натисни значок налаштувань біля адреси → Налаштування сайту → Мікрофон → Дозволити, потім перезавантаж сторінку. Дозвіл macOS окремо перевір у Системні параметри → Конфіденційність і безпека → Мікрофон.";
    return "Chrome не підтвердив дозвіл на мікрофон. Перевір налаштування сайту біля адреси та дозвіл Chrome у macOS. Якщо обидва вже дозволені, повністю закрий Chrome (⌘Q), відкрий його знову й перевір вибраний пристрій у Системні параметри → Звук → Вхід.";
  }
  if(name==="NotFoundError"||name==="DevicesNotFoundError")return "Не знайшов мікрофон. Під’єднай його й перевір, чи вибрано правильний пристрій у налаштуваннях звуку.";
  if(name==="NotReadableError"||name==="TrackStartError")return "Не вдалося ввімкнути мікрофон. Можливо, його зараз використовує інша програма.";
  return "Не вдалося отримати доступ до мікрофона. Перевір його підключення та дозвіл у браузері.";
}

function PolicyBoard({room}:{room:PublicRoom}) {
  const count=room.players.length; const profile=count<=6?"5–6":count<=8?"7–8":"9+";
  const powers=profile==="5–6"?["","","Перегляд колоди","Страта","Страта",""]:profile==="7–8"?["","Перевірка","Позачергові вибори","Страта","Страта",""]:["Перевірка","Перевірка","Позачергові вибори","Страта","Страта",""];
  return <div className="grid grid-cols-1 gap-5 2xl:grid-cols-2"><div className="border border-[#b8ad98] bg-[#d6cbb5] p-5 text-[#211c17] sm:p-7"><div className="flex items-baseline justify-between"><h2 className="m-0 text-2xl font-black">ЛІБЕРАЛЬНЕ ПОЛЕ</h2><span className="text-xs font-bold">{room.liberalPolicies} / 5</span></div><div className="mt-4 grid grid-cols-5 gap-2">{Array.from({length:5},(_,i)=><div key={i} className={`flex min-h-20 items-center justify-center border border-[#7c725f] text-center text-[10px] font-bold sm:min-h-24 ${i<room.liberalPolicies?"bg-[#f0e6d2]":"bg-[#b8ad98]"}`}>{i<room.liberalPolicies?"LIBERAL":"LIBERAL LAW"}</div>)}</div></div><div className="border border-[#72292d] bg-[#32191a] p-5 sm:p-7"><div className="flex items-baseline justify-between"><h2 className="m-0 text-2xl font-black">ФАШИСТСЬКЕ ПОЛЕ</h2><span className="text-xs font-bold">{room.fascistPolicies} / 6 · {profile}</span></div><div className="mt-4 grid grid-cols-6 gap-2">{Array.from({length:6},(_,i)=><div key={i} className={`flex min-h-20 flex-col items-center justify-center border border-[#854044] p-1 text-center text-[9px] font-bold sm:min-h-24 ${i<room.fascistPolicies?"bg-[#a9252d]":"bg-[#482426]"}`}>{i<room.fascistPolicies?"FASCIST":powers[i]||"FASCIST LAW"}<span className="mt-2 text-[8px] font-normal text-[#dfbbb3]">{powers[i]}</span></div>)}</div></div><div className="flex flex-wrap items-center gap-4 border border-[#493b36] bg-[#1a1715] px-5 py-4 text-sm"><strong>Виборчий трек</strong>{[1,2,3].map(n=><span key={n} className={`grid size-9 place-items-center border ${room.electionTracker>=n?"border-[#a9252d] bg-[#a9252d]":"border-[#493b36]"}`}>{n}</span>)}<span className="ml-auto text-[#b2a79b]">Урядів відхилено: {room.electionCount}</span></div><div className="grid grid-cols-2 gap-3 border border-[#493b36] bg-[#1a1715] p-4 text-sm"><div><span className="text-[#a99d91]">КОЛОДА</span><p className="mb-0 mt-2 font-bold">{room.drawPileCount} карт залишилося</p></div><div><span className="text-[#a99d91]">ВІДБІЙ</span><p className="mb-0 mt-2 font-bold">{room.discardPileCount} карт · {room.discardTop?(room.discardTop==="liberal"?"ліберальна":"фашистська"):"порожньо"}</p></div><div className="col-span-2 border-t border-[#493b36] pt-3 text-[#b2a79b]">Останній ухвалений закон: {room.lastPolicy?(room.lastPolicy==="liberal"?"ліберальний":"фашистський"):"ще не було"}</div></div></div>;
}

function GameActions({room,meId,role,hand,vetoRequest,peek,emit}:{room:PublicRoom;meId:string;role:PrivateRoleCard|null;hand:Policy[];vetoRequest:string;peek:Policy[];emit:(event:string,data?:Record<string,unknown>)=>void}) {
  const [selected,setSelected]=useState<number|null>(null); const isPresident=room.presidentId===meId; const isChancellor=room.chancellorId===meId;
  useEffect(()=>setSelected(null),[room.phase,hand.length]);
  if(room.status==="finished")return <div className="mt-5 border border-[#493b36] p-5"><p className="text-lg">{room.winner==="liberal"?"Перемога лібералів":"Перемога фашистів"}</p><p className="text-[#b2a79b]">{room.winReason}</p></div>;
  return <div className="mt-5 space-y-4">
    {room.phase==="nomination"&&isPresident&&<><p className="text-[#b2a79b]">Висунь кандидата на посаду канцлера.</p><div className="grid grid-cols-2 gap-2">{room.players.filter(p=>p.isAlive&&p.connected&&p.id!==meId&&p.id!==room.lastChancellorId&&(!(room.players.filter(x=>x.isAlive).length>5)||p.id!==room.previousPresidentId)).map(p=><button className={button} key={p.id} onClick={()=>emit("election:nominate",{chancellorId:p.id})}>{p.name}</button>)}</div></>}
    {room.phase==="nomination"&&!isPresident&&<p className="text-[#b2a79b]">Очікуємо, поки президент висуне канцлера.</p>}
    {room.phase==="election"&&<><p>Президент: <b>{room.players.find(p=>p.id===room.presidentId)?.name}</b><br/>Кандидат у канцлери: <b>{room.players.find(p=>p.id===room.proposedChancellorId)?.name}</b></p><p className="text-[#b2a79b]">Голосують усі гравці: уряд схвалити чи відхилити?</p><div className="grid grid-cols-2 gap-3"><LawCard party="yes" onClick={()=>emit("election:vote",{choice:true})}>JA! · ЗА</LawCard><LawCard party="no" onClick={()=>emit("election:vote",{choice:false})}>NEIN · ПРОТИ</LawCard></div><p className="text-sm text-[#b2a79b]">Подано голосів: {room.votesCast}/{room.players.filter(p=>p.isAlive&&p.connected).length}</p></>}
    {(room.phase==="president-discard"&&isPresident||room.phase==="chancellor-discard"&&isChancellor)&&<><p className="text-[#b2a79b]">{room.phase==="president-discard"?"Обери один закон для скидання. Дві інші карти побачить канцлер.":"Обери закон, який уряд прийме."}</p><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{hand.map((card,index)=><LawCard key={`${card}-${index}`} party={card} selected={selected===index} onClick={()=>setSelected(index)}>{card==="liberal"?"ЛІБЕРАЛЬНИЙ ЗАКОН":"ФАШИСТСЬКИЙ ЗАКОН"}</LawCard>)}</div>{selected!==null&&<button className={`${primary} w-full`} onClick={()=>{emit(room.phase==="president-discard"?"legislation:president-discard":"legislation:chancellor-enact",{index:selected});setSelected(null);}}>Підтвердити вибір</button>}{room.phase==="chancellor-discard"&&room.fascistPolicies>=5&&<button className={`${button} w-full`} onClick={()=>emit("legislation:veto",{choice:"request"})}>Запросити вето</button>}</>}
    {room.phase==="president-discard"&&!isPresident&&<p className="text-[#b2a79b]">Президент таємно обирає закон для скидання.</p>}{room.phase==="chancellor-discard"&&!isChancellor&&<p className="text-[#b2a79b]">Канцлер обирає закон. Карти бачить лише канцлер.</p>}
    {room.phase==="veto-response"&&isPresident&&<div className="border border-[#6f262b] p-4"><p>{vetoRequest} просить відхилити обидва закони. Погодитися?</p><div className="mt-3 flex gap-2"><button className={primary} onClick={()=>emit("legislation:veto",{choice:"accept"})}>Погодитися на вето</button><button className={button} onClick={()=>emit("legislation:veto",{choice:"deny"})}>Відмовити</button></div></div>}
    {room.phase==="veto-response"&&!isPresident&&<p className="text-[#b2a79b]">Президент вирішує, чи прийняти вето канцлера.</p>}
    {(["power-investigate","power-special-election","power-execute"].includes(room.phase))&&isPresident&&<><p className="text-[#ddc18e]">{room.pendingPower==="investigate"?"Перевір партійну належність гравця. Роль не розкривається.":room.pendingPower==="special-election"?"Обери гравця, який проведе позачергові вибори.":"Обери гравця для страти."}</p><div className="grid grid-cols-2 gap-2">{room.players.filter(p=>p.isAlive&&p.id!==meId).map(p=><button className={button} key={p.id} onClick={()=>emit("power:select",{targetId:p.id})}>{p.name}</button>)}</div></>}
    {(["power-investigate","power-special-election","power-execute"].includes(room.phase))&&!isPresident&&<p className="text-[#b2a79b]">Президент використовує повноваження.</p>}
    {room.phase==="power-policy-peek"&&<><p>Таємний перегляд верхніх карт колоди.</p>{peek.length>0&&<div className="grid grid-cols-3 gap-2">{peek.map((p,i)=><div key={i} className={`border p-3 text-center text-sm ${p==="fascist"?"border-[#8d2228] bg-[#3a191a]":"border-[#b8ad98] bg-[#d6cbb5] text-[#211c17]"}`}>{p==="fascist"?"Фашистський":"Ліберальний"}</div>)}</div>}<button className={button} onClick={()=>emit("power:continue")}>Продовжити</button></>}
    {role&&<p className="border-t border-[#493b36] pt-4 text-sm text-[#9d9185]">Твоя роль: {roleName[role.role]} · інформація про роль видна лише тобі.</p>}
  </div>;
}

function RulesText(){return <div className="mt-5 space-y-5 text-[#d0c6bb]"><section><h3 className="text-xl font-bold text-white">Гравці</h3><p>Потрібно від 5 гравців. Верхньої межі немає; для компаній понад 10 гравців використовується поле 9+.</p><p>Відкривається в браузері, безкоштовно.</p></section><section><h3 className="text-xl font-bold text-white">Мета</h3><p>Ліберали перемагають, коли ухвалять 5 ліберальних законів або страчують Гітлера. Фашисти перемагають із 6 фашистськими законами або якщо Гітлера оберуть канцлером після трьох фашистських законів.</p></section><section><h3 className="text-xl font-bold text-white">Вибори та голосування</h3><p>Президент щораунду висуває канцлера. Усі живі гравці одночасно голосують картками Ja! або Nein. Для схвалення потрібна більшість. Три відхилені уряди поспіль автоматично ухвалюють верхній закон із колоди.</p></section><section><h3 className="text-xl font-bold text-white">Законодавча сесія</h3><p>Після схвалення уряду президент таємно тягне три закони, скидає один і передає два канцлеру. Канцлер ухвалює один із них, а інший скидає. Після п’яти фашистських законів канцлер може запросити вето; президент має погодитися або відхилити його.</p></section><section><h3 className="text-xl font-bold text-white">Повноваження</h3><p>Повноваження президента залежать від кількості гравців: перевірка партійної належності, позачергові вибори, страта або перегляд трьох верхніх карт. Перевірка показує партію, але не роль.</p></section></div>}
