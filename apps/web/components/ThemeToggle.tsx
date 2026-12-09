"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { applyTheme, THEME_KEY as KEY, type Theme } from "@/lib/theme";

export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");

  useEffect(() => {
    setTheme((localStorage.getItem(KEY) as Theme | null) ?? "system");
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => (localStorage.getItem(KEY) ?? "system") === "system" && applyTheme("system");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  const choose = (t: Theme) => {
    setTheme(t);
    localStorage.setItem(KEY, t);
    applyTheme(t);
  };

  const options: Array<[Theme, typeof Sun, string]> = [
    ["light", Sun, "Light"],
    ["system", Monitor, "System"],
    ["dark", Moon, "Dark"],
  ];
  return (
    <div className="segmented" role="radiogroup" aria-label="Theme">
      {options.map(([value, Icon, label]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={theme === value}
          aria-label={label}
          title={label}
          className={theme === value ? "on" : ""}
          onClick={() => choose(value)}
        >
          <Icon size={14} />
        </button>
      ))}
    </div>
  );
}
