import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { AppLogo } from "@/components/AppLogo";
import { Button } from "@/components/ui/button";
import { LogOut, ReceiptText, Users, WalletCards } from "lucide-react";

export const Route = createFileRoute("/profile")({
  head: () => ({
    meta: [
      { title: "Profile portfolio — Ledgerly" },
      {
        name: "description",
        content: "View your Ledgerly profile portfolio and account details.",
      },
    ],
  }),
  component: ProfilePage,
});

function ProfilePage() {
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setAuthReady(true);
    });
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setAuthReady(true);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (authReady && !session) navigate({ to: "/auth" });
  }, [authReady, session, navigate]);

  if (!authReady || !session) {
    return (
      <div className="grid min-h-screen place-items-center bg-background">
        <p className="label-caps">Loading your profile…</p>
      </div>
    );
  }

  const email = session.user.email ?? "No email";
  const initials = email.slice(0, 2).toUpperCase();
  const joined = session.user.created_at
    ? new Date(session.user.created_at).toLocaleDateString("en-IN", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "Not available";

  return (
    <main className="min-h-screen bg-background text-foreground">
      <header className="bg-ink px-5 py-5 text-paper">
        <div className="mx-auto flex max-w-4xl items-center justify-between">
          <a href="/" className="flex items-center gap-3">
            <AppLogo className="size-11" />
            <div>
              <p className="font-display text-lg">Ledgerly</p>
              <p className="text-xs text-paper/60">Profile portfolio</p>
            </div>
          </a>
          <Button
            variant="outline"
            className="text-foreground"
            onClick={async () => {
              await supabase.auth.signOut();
              navigate({ to: "/auth" });
            }}
          >
            <LogOut /> Sign out
          </Button>
        </div>
      </header>

      <div className="mx-auto max-w-4xl space-y-6 p-5 py-10 md:p-8">
        <section className="glass-panel flex flex-col gap-5 p-6 sm:flex-row sm:items-center">
          <div className="grid size-20 shrink-0 place-items-center rounded-2xl bg-primary font-display text-2xl text-primary-foreground">
            {initials}
          </div>
          <div className="min-w-0">
            <p className="label-caps">User profile</p>
            <h1 className="mt-2 truncate font-display text-3xl">{email}</h1>
            <p className="mt-2 text-sm text-muted-foreground">Ledgerly member since {joined}</p>
          </div>
        </section>

        <section>
          <p className="label-caps">Your portfolio</p>
          <h2 className="mt-2 font-display text-2xl">Everything in your Ledgerly account</h2>
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <a href="/#overview" className="rounded-xl border bg-card p-5 hover:border-primary">
              <WalletCards className="size-5 text-accent" />
              <p className="mt-4 font-display text-lg">Dashboard</p>
              <p className="mt-1 text-sm text-muted-foreground">Overview, budget and monthly insights.</p>
            </a>
            <a href="/#ledger" className="rounded-xl border bg-card p-5 hover:border-primary">
              <ReceiptText className="size-5 text-sky" />
              <p className="mt-4 font-display text-lg">Expense ledger</p>
              <p className="mt-1 text-sm text-muted-foreground">Review all recorded expenses.</p>
            </a>
            <a href="/#shared" className="rounded-xl border bg-card p-5 hover:border-primary">
              <Users className="size-5 text-violet" />
              <p className="mt-4 font-display text-lg">Shared expenses</p>
              <p className="mt-1 text-sm text-muted-foreground">Manage splits and debts with friends.</p>
            </a>
          </div>
        </section>

        <section className="rounded-xl border bg-card p-5">
          <div className="flex items-center gap-3">
            <AppLogo className="size-12" />
            <div>
              <p className="font-display text-lg">Ledgerly</p>
              <p className="text-sm text-muted-foreground">Smart expense ledger for everyday money.</p>
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
