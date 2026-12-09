import Link from "next/link";
import { Logo } from "./brand/Logo";
import { ThemeToggle } from "./ThemeToggle";

export function AppHeader() {
  return (
    <header className="app-header">
      <div className="app-header-inner">
        <Link href="/" className="logo-link" aria-label="FlowForge home">
          <Logo />
        </Link>
        <nav className="app-nav">
          <a href="#workflows">Workflows</a>
          <a href="#templates">Templates</a>
        </nav>
        <div className="spacer" />
        <ThemeToggle />
      </div>
    </header>
  );
}
