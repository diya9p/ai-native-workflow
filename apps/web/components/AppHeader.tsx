import Link from "next/link";
import { Logo } from "./brand/Logo";
import { HeaderCta } from "./HeaderCta";
import { ThemeToggle } from "./ThemeToggle";
import { UserMenu } from "./UserMenu";

const MARKETING_LINKS = [
  ["Features", "/#features"],
  ["How it works", "/#how"],
  ["Integrations", "/#integrations"],
  ["FAQ", "/#faq"],
] as const;

/** Top bar. "marketing" is the public landing page; "app" is the signed-in product. */
export function AppHeader({ variant = "marketing" }: { variant?: "marketing" | "app" }) {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <Link href={variant === "app" ? "/workflows" : "/"} className="logo-link" aria-label="FlowForge home">
          <Logo />
        </Link>
        <nav className="app-nav">
          {variant === "app" ? (
            <>
              <Link href="/workflows">Workflows</Link>
              <a href="#templates">Templates</a>
            </>
          ) : (
            MARKETING_LINKS.map(([label, href]) => <a key={href} href={href}>{label}</a>)
          )}
        </nav>
        <div className="spacer" />
        <ThemeToggle />
        {variant === "app" ? (
          <UserMenu />
        ) : (
          <HeaderCta />
        )}
      </div>
    </header>
  );
}
