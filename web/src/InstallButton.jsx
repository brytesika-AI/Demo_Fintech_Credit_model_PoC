import React, { useEffect, useRef, useState } from "react";

// Always-visible "Install app". Uses the browser's install prompt when offered;
// otherwise shows the exact steps for Edge / Chrome / Android / iPhone.
export default function InstallButton({ variant = "dark" }) {
  const [prompt, setPrompt] = useState(() => window.__bip);
  const [installed, setInstalled] = useState(() => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone);
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    const ready = () => setPrompt(window.__bip);
    const done = () => { setInstalled(true); setPrompt(null); };
    window.addEventListener("bip-ready", ready);
    window.addEventListener("appinstalled", done);
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener("click", close);
    return () => { window.removeEventListener("bip-ready", ready); window.removeEventListener("appinstalled", done); document.removeEventListener("click", close); };
  }, []);
  const ua = navigator.userAgent;
  const ios = /iphone|ipad|ipod/i.test(ua);
  const android = /android/i.test(ua);
  const edge = /edg\//i.test(ua);
  const cls = variant === "dark"
    ? "border-jyellow bg-jyellow text-navy hover:bg-white"
    : "border-navy bg-navy text-white hover:bg-navy-2";

  if (installed) return <span className={`chip ${variant === "dark" ? "border-jyellow/60 bg-jyellow/10 text-jyellow" : "border-emerald-200 bg-emerald-50 text-emerald-800"}`}>✓ App installed</span>;

  async function click(e) {
    e.stopPropagation();
    if (prompt) {
      prompt.prompt();
      const r = await prompt.userChoice.catch(() => null);
      if (r?.outcome === "accepted") setInstalled(true);
      window.__bip = null; setPrompt(null);
    } else setOpen((o) => !o);
  }
  const steps = ios
    ? ["Open this page in Safari", "Tap the Share button", "Choose “Add to Home Screen”"]
    : android
      ? ["Tap the ⋮ menu in Chrome", "Choose “Install app” (or “Add to Home screen”)"]
      : edge
        ? ["Click the ⋯ menu (top right of Edge)", "Choose Apps → “Install this site as an app”", "Click Install"]
        : ["Click the install icon at the right of the address bar", "or ⋮ menu → “Cast, save and share” → “Install page as app”"];

  return (
    <span className="relative inline-block" ref={ref}>
      <button onClick={click} className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-semibold ${cls}`}>
        <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3v12m0 0l-4-4m4 4l4-4M5 21h14" /></svg>
        Install app
      </button>
      {open && (
        <div className="absolute right-0 z-50 mt-2 w-[280px] rounded-xl border border-hair bg-white p-4 text-left text-[12.5px] text-ink shadow-xl">
          <div className="font-semibold">Install the Workbench as an app</div>
          <p className="mt-1 text-mute">Works offline and opens in its own window, like a native app.</p>
          <ol className="mt-2 list-decimal space-y-1 pl-4">{steps.map((s) => <li key={s}>{s}</li>)}</ol>
        </div>
      )}
    </span>
  );
}
