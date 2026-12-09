import type { LucideIcon } from "lucide-react";
import {
  Bot,
  Braces,
  CircleDot,
  Clock,
  GitBranch,
  Globe,
  Hand,
  IndianRupee,
  MessageCircle,
  Play,
  Sheet,
  Sparkles,
  WandSparkles,
  Webhook,
} from "lucide-react";

/** Icon for each node type, shared by the palette and the canvas. */
const ICONS: Record<string, LucideIcon> = {
  "trigger.manual": Play,
  "trigger.webhook": Webhook,
  "trigger.schedule": Clock,
  "http.request": Globe,
  "data.transform": WandSparkles,
  "data.code": Braces,
  "logic.condition": GitBranch,
  "ai.llm": Sparkles,
  "ai.agent": Bot,
  "human.approval": Hand,
  "whatsapp.send": MessageCircle,
  "razorpay.payments": IndianRupee,
  "sheets.rows": Sheet,
};

export function nodeIcon(type: string): LucideIcon {
  return ICONS[type] ?? CircleDot;
}

/** Catalog category -> CSS class suffix, which picks the category colour (see globals.css). */
export function categoryClass(category: string | undefined): string {
  return `cat-${(category ?? "Actions").toLowerCase()}`;
}
