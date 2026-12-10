"use client";

import React, { useEffect, useState } from "react";
import { getSupabaseClient, isSupabaseConfigured } from "@/lib/supabase";
import { db } from "@/lib/db";
import { syncWithSupabase } from "@/lib/sync";
import { Lock, Mail, KeyRound, Loader2 } from "lucide-react";

const ALLOWED_EMAIL = process.env.NEXT_PUBLIC_ALLOWED_EMAIL?.trim().toLowerCase() || "";

async function clearLocalWorkspace() {
  await Promise.all([
    db.notes.clear(),
    db.todos.clear(),
    db.todoLists.clear(),
    db.artifacts.clear(),
  ]);
}

export const AuthGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [checking, setChecking] = useState(isSupabaseConfigured);
  const [isAuthenticated, setIsAuthenticated] = useState(!isSupabaseConfigured);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isSignUp, setIsSignUp] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) {
      setChecking(false);
      setIsAuthenticated(true);
      return;
    }

    let mounted = true;

    const handleSession = async (sessionEmail?: string | null) => {
      if (!mounted) return;
      if (!sessionEmail) {
        setIsAuthenticated(false);
        setChecking(false);
        return;
      }
      if (ALLOWED_EMAIL && sessionEmail.toLowerCase() !== ALLOWED_EMAIL) {
        await supabase.auth.signOut();
        await clearLocalWorkspace();
        if (mounted) {
          setError("This account is not authorized to access this workspace.");
          setIsAuthenticated(false);
          setChecking(false);
        }
        return;
      }
      setIsAuthenticated(true);
      setChecking(false);
      void syncWithSupabase();
    };

    supabase.auth.getSession().then(({ data }) => {
      void handleSession(data.session?.user?.email ?? null);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "SIGNED_OUT") {
        void clearLocalWorkspace();
        setIsAuthenticated(false);
        setChecking(false);
        return;
      }
      void handleSession(session?.user?.email ?? null);
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  if (checking) {
    return (
      <div className="flex h-screen w-screen items-center justify-center bg-neutral-950 text-neutral-400 text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
        <span>Checking session...</span>
      </div>
    );
  }

  if (isAuthenticated) {
    return <>{children}</>;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const supabase = getSupabaseClient();
    if (!supabase) return;

    const cleanEmail = email.trim();
    if (ALLOWED_EMAIL && cleanEmail.toLowerCase() !== ALLOWED_EMAIL) {
      setError("This email is not authorized for this workspace.");
      return;
    }

    setSubmitting(true);
    setError(null);
    setInfo(null);

    try {
      const res = isSignUp
        ? await supabase.auth.signUp({ email: cleanEmail, password })
        : await supabase.auth.signInWithPassword({ email: cleanEmail, password });

      if (res.error) {
        setError(res.error.message);
      } else if (isSignUp && !res.data.session) {
        setInfo("Account created. Check your email to confirm, then sign in.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen w-screen items-center justify-center bg-neutral-950 p-4 text-neutral-100 font-sans">
      <div className="w-full max-w-sm rounded-2xl border border-neutral-800 bg-neutral-900/90 p-6 shadow-2xl backdrop-blur-xl space-y-5">
        <div className="flex flex-col items-center text-center space-y-2">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-indigo-500/20 border border-indigo-500/30 text-indigo-400">
            <Lock className="w-5 h-5" />
          </div>
          <h1 className="text-lg font-bold tracking-tight text-white">
            {isSignUp ? "Create Your Account" : "Sign In to MyNotes"}
          </h1>
          <p className="text-xs text-neutral-400">
            Your notes and todos are private and synced across devices.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-neutral-400">Email</span>
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                required
                autoFocus
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full rounded-xl border border-neutral-800 bg-neutral-950 pl-9 pr-3 py-2 text-xs text-neutral-100 placeholder-neutral-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-neutral-400">Password</span>
            <div className="relative">
              <KeyRound className="w-3.5 h-3.5 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                required
                minLength={6}
                placeholder="••••••••"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full rounded-xl border border-neutral-800 bg-neutral-950 pl-9 pr-3 py-2 text-xs text-neutral-100 placeholder-neutral-600 focus:border-indigo-500 focus:outline-none"
              />
            </div>
          </label>

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-950/40 px-3 py-2 text-[11px] text-rose-300">
              {error}
            </p>
          )}
          {info && (
            <p className="rounded-lg border border-emerald-500/30 bg-emerald-950/40 px-3 py-2 text-[11px] text-emerald-300">
              {info}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 py-2.5 text-xs font-semibold text-white shadow-lg shadow-indigo-600/25 transition-colors flex items-center justify-center gap-2"
          >
            {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            <span>{isSignUp ? "Create Account" : "Sign In"}</span>
          </button>
        </form>

        {!ALLOWED_EMAIL && (
          <div className="pt-2 border-t border-neutral-800 text-center">
            <button
              type="button"
              onClick={() => {
                setIsSignUp((v) => !v);
                setError(null);
                setInfo(null);
              }}
              className="text-[11px] text-neutral-400 hover:text-indigo-300 transition-colors"
            >
              {isSignUp ? "Already have an account? Sign in" : "First time? Create an account"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
