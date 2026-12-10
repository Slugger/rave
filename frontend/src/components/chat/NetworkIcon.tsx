import {
  AtSign,
  BriefcaseBusiness,
  Camera,
  Cloud,
  Gamepad2,
  Hash,
  MessageCircle,
  MessageCircleMore,
  MessageSquareText,
  MessagesSquare,
  Send,
  Shield,
  type LucideIcon,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A network's mark: a generic glyph on the network's colour (no brand logos,
 * which are trademarks). Unknown networks get a neutral bubble.
 */
const NETWORK_ICONS: Record<string, { icon: LucideIcon; color: string }> = {
  whatsapp: { icon: MessageCircle, color: "#25D366" },
  signal: { icon: Shield, color: "#3A76F0" },
  telegram: { icon: Send, color: "#229ED9" },
  gmessages: { icon: MessageSquareText, color: "#1A73E8" },
  sms: { icon: MessageSquareText, color: "#1A73E8" },
  facebook: { icon: MessageCircleMore, color: "#0866FF" },
  meta: { icon: MessageCircleMore, color: "#0866FF" },
  instagram: { icon: Camera, color: "#E1306C" },
  slack: { icon: Hash, color: "#4A154B" },
  linkedin: { icon: BriefcaseBusiness, color: "#0A66C2" },
  bluesky: { icon: Cloud, color: "#1185FE" },
  twitter: { icon: AtSign, color: "#000000" },
  discord: { icon: Gamepad2, color: "#5865F2" },
  matrix: { icon: MessagesSquare, color: "#0DBD8B" },
};

export function NetworkIcon({ network, className }: { network: string | null | undefined; className?: string }) {
  const key = (network || "matrix").toLowerCase();
  const n = NETWORK_ICONS[key];
  const Icon = n?.icon ?? MessageCircle;
  return (
    <span
      aria-hidden
      data-testid="network-icon"
      data-network={key}
      className={cn(
        "inline-flex size-4 shrink-0 items-center justify-center rounded-full text-white",
        !n && "bg-muted-foreground",
        className,
      )}
      style={n ? { background: n.color } : undefined}
    >
      <Icon className="size-[62%]" strokeWidth={2.5} />
    </span>
  );
}
