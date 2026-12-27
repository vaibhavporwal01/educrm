import { MessageCircle, MessageSquareText, Mail, Phone, PhoneMissed, Video, MessagesSquare, DoorOpen, FileText, StickyNote } from "lucide-react";

// Channels are shown by name and a neutral icon, never a brand logo.
export function ChannelIcon({ channel, missed }: { channel: string; missed?: boolean }) {
  const p = { className: "ico", "aria-hidden": true } as const;
  switch (channel) {
    case "whatsapp": return <MessageCircle {...p} />;
    case "sms": return <MessageSquareText {...p} />;
    case "email": return <Mail {...p} />;
    case "call": return missed ? <PhoneMissed {...p} /> : <Phone {...p} />;
    case "video": return <Video {...p} />;
    case "webchat": return <MessagesSquare {...p} />;
    case "walkin": return <DoorOpen {...p} />;
    case "form": return <FileText {...p} />;
    default: return <StickyNote {...p} />;
  }
}

export function StageMark({ stage }: { stage: string }) {
  const order = ["new", "contacted", "counselling", "applied", "enrolled"];
  const n = stage === "lost" ? 0 : order.indexOf(stage) + 1;
  const label = { new: "New", contacted: "Contacted", counselling: "Counselling", applied: "Applied", enrolled: "Enrolled", lost: "Lost" }[stage] ?? stage;
  return (
    <span className="st">
      <i aria-hidden>{[1, 2, 3, 4, 5].map((k) => <u key={k} className={k <= n ? "d" : ""} />)}</i>
      {label}
    </span>
  );
}
