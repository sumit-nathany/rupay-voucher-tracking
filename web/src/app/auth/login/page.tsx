import { LoginForm } from '@/components/auth/login-form';

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main className="min-h-dvh">
      <div className="grid min-h-dvh lg:grid-cols-2">
        {/* Brand panel */}
        <section className="relative flex flex-col justify-between border-r border-border bg-sidebar p-8 sm:p-12 lg:p-14">
          <div>
            <span className="eyebrow">CardPerks · RuPay benefits</span>
          </div>
          <div className="max-w-lg py-12 lg:py-0">
            <span
              aria-hidden
              className="mb-8 inline-grid h-14 w-14 place-items-center rounded-2xl bg-primary text-lg font-bold tracking-tight text-primary-foreground shadow-sm"
            >
              C
            </span>
            <h1 className="font-display font-normal text-5xl leading-[1.03] text-foreground sm:text-6xl">
              Your benefits, in good order.
            </h1>
            <div className="my-8 h-px max-w-xs bg-border" />
            <p className="text-lg leading-relaxed text-muted-foreground">
              A little more value from every card. Keep track of benefits, orders, and coupons in one place.
            </p>
          </div>
          <p className="text-xs text-muted-foreground">An invite-only space for your RuPay benefits.</p>
        </section>

        {/* Login panel */}
        <section className="flex items-center justify-center px-4 py-12 sm:px-10 bg-background">
          <div className="w-full max-w-md">
            <div className="rounded-xl border border-border bg-card p-8 shadow-sm sm:p-10">
              <h2 className="font-display font-normal text-3xl text-foreground">Sign in</h2>
              <p className="mt-2 text-sm text-muted-foreground">Use the email and password from your invite.</p>
              <p className="mb-6 mt-4 rounded-xl bg-muted/50 px-3 py-2.5 text-xs leading-relaxed text-muted-foreground">
                First time? Open your <strong className="font-medium text-foreground">invite email</strong>, set a password, then return here.
              </p>
              <LoginForm initialError={error} />
            </div>
          </div>
        </section>
      </div>
    </main>
  );
}
