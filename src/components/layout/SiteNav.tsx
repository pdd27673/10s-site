"use client";

import Link from "next/link";
import { BrandMark } from "@/components/BrandMark";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import type { ReactNode } from "react";

type Tab = "courts" | "alerts" | "settings" | "admin";

interface SiteNavProps {
  userEmail?: string | null;
  isAdmin?: boolean;
  activeTab?: Tab;
  onTabChange?: (tab: Tab) => void;
  isGuest?: boolean;
}

const icon = (path: ReactNode) => (
  <svg aria-hidden className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24">
    {path}
  </svg>
);

const ICONS = {
  courts: icon(<><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16M3 12h18" /></>),
  alerts: icon(<path d="M15 17h5l-1.4-1.4a2 2 0 0 1-.6-1.4V11a6 6 0 1 0-12 0v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0a3 3 0 1 1-6 0" />),
  settings: icon(<path d="M4 7h9m4 0h3M4 17h3m4 0h9M15 5v4M9 15v4" />),
  admin: icon(<path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z" />),
  map: icon(<><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21z" /><circle cx="12" cy="9.5" r="2.5" /></>),
  signIn: icon(<path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 8l4 4-4 4m4-4H4" />),
};

const barItem = "flex flex-1 flex-col items-center justify-center gap-0.5 min-h-14 text-[11px] font-medium cursor-pointer transition-colors";

export function SiteNav({ userEmail, isAdmin, activeTab, onTabChange, isGuest }: SiteNavProps) {
  const pathname = usePathname();
  const isDashboard = pathname === "/dashboard";
  const signedIn = !isGuest && Boolean(userEmail);

  const truncateEmail = (email: string) => {
    if (email.length <= 22) return email;
    const [user, domain] = email.split("@");
    if (!domain) return email.slice(0, 20) + "...";
    const truncUser = user.length > 10 ? user.slice(0, 10) + "…" : user;
    return `${truncUser}@${domain}`;
  };

  const navTabs: { id: Tab; label: string }[] = [
    { id: "courts", label: "Courts" },
    { id: "alerts", label: "Alerts" },
    { id: "settings", label: "Settings" },
    ...(isAdmin ? [{ id: "admin" as const, label: "Admin" }] : []),
  ];

  const signInLink = (
    <Link
      href="/login"
      className="inline-flex items-center min-h-10 sm:min-h-0 px-4 py-1.5 bg-[var(--green)] text-black rounded-full text-sm font-bold hover:bg-green-400 transition-colors"
    >
      Sign in
    </Link>
  );

  return (
    <>
      <header className="sticky top-0 z-40 bg-[var(--bg)]/90 backdrop-blur-md">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <Link href="/" className="flex items-center gap-2 min-h-11 shrink-0 group">
            <BrandMark className="w-7 h-7 group-hover:opacity-90 transition-opacity" />
            <span className="font-[family-name:var(--font-bricolage)] font-bold text-sm tracking-tight text-[var(--text)]">
              <span className="sm:hidden">Time for Tennis</span>
              <span className="hidden sm:inline">TFT</span>
            </span>
          </Link>

          {/* Map link: no account needed. Phones have it in the bottom bar. */}
          <Link
            href="/map"
            className="hidden sm:block px-3 py-1.5 rounded-full text-sm text-[var(--text-2)] hover:text-[var(--text)] hover:bg-[var(--surface-2)] transition-colors shrink-0"
          >
            Map
          </Link>

          {isDashboard && signedIn && (
            <nav aria-label="Dashboard" className="hidden sm:flex items-center gap-1 flex-1 justify-center">
              {navTabs.map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => onTabChange?.(tab.id)}
                  aria-current={activeTab === tab.id ? "page" : undefined}
                  className={`px-4 py-1.5 rounded-full text-sm transition-colors cursor-pointer ${
                    activeTab === tab.id
                      ? "bg-[var(--surface-3)] text-[var(--text)] font-bold"
                      : "text-[var(--text-2)] font-medium hover:text-[var(--text)]"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </nav>
          )}

          <div className="flex items-center gap-3 shrink-0">
            {signedIn ? (
              <>
                <span className="hidden sm:block text-xs text-[var(--text-3)]">{truncateEmail(userEmail!)}</span>
                <button
                  onClick={() => signOut({ callbackUrl: "/" })}
                  className="min-h-10 sm:min-h-0 px-4 py-1.5 bg-[var(--surface-2)] text-[var(--text-2)] rounded-full text-sm font-medium hover:bg-[var(--surface-3)] hover:text-[var(--text)] transition-colors cursor-pointer"
                >
                  Sign out
                </button>
              </>
            ) : (
              signInLink
            )}
          </div>
        </div>
      </header>

      {/* Phones: the main sections sit within reach of a thumb. */}
      {isDashboard && (
        <nav
          aria-label="Main"
          className="sm:hidden fixed inset-x-0 bottom-0 z-40 flex bg-[var(--surface)]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_rgba(0,0,0,0.5)]"
        >
          {(signedIn ? navTabs : navTabs.slice(0, 1)).map((tab) => {
            const current = signedIn ? activeTab === tab.id : true;
            return (
              <button
                key={tab.id}
                onClick={() => (signedIn ? onTabChange?.(tab.id) : window.scrollTo({ top: 0 }))}
                aria-current={current ? "page" : undefined}
                className={`${barItem} ${current ? "text-[var(--text)]" : "text-[var(--text-3)]"}`}
              >
                <span className={current ? "text-[var(--green)]" : ""}>{ICONS[tab.id]}</span>
                {tab.label}
              </button>
            );
          })}
          <Link href="/map" className={`${barItem} text-[var(--text-3)]`}>
            {ICONS.map}
            Map
          </Link>
          {!signedIn && (
            <Link href="/login" className={`${barItem} text-[var(--text-3)]`}>
              {ICONS.signIn}
              Sign in
            </Link>
          )}
        </nav>
      )}
    </>
  );
}
