import Link from "next/link";
import { Logo } from "./brand/Logo";
import { MarketingNav } from "./MarketingNav";
import { ThemeToggle } from "./ThemeToggle";
import { UserMenu } from "./UserMenu";

/** Top bar. "marketing" is the public landing page; "app" is the signed-in product. */
export function AppHeader({ variant = "marketing" }: { variant?: "marketing" | "app" }) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <Link href={variant === "app" ? "/workflows" : "/"} className="logo-link" aria-label="FlowForge home">
          <Logo />
        </Link>
        {variant === "app" ? (
          <>
            <nav className="app-nav">
              <Link href="/workflows">Workflows</Link>
              <a href="#templates">Templates</a>
            </nav>
            <div className="spacer" />
            <ThemeToggle />
            <UserMenu />
          </>
        ) : (
          <MarketingNav />
        )}
      </div>
    </header>
  );
}
