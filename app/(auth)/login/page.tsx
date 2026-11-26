import { LoginForm } from "./login-form";

export default function LoginPage() {
  return (
    <main className="mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-6 py-16">
      <div className="mb-8 space-y-3">
        <p className="text-muted-foreground text-sm font-medium tracking-wide">
          Letters, Notices &amp; Claims
        </p>
        <h1 className="text-3xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-muted-foreground text-sm leading-6">
          Sign in with the account provided by your administrator.
        </p>
      </div>
      <LoginForm />
    </main>
  );
}
