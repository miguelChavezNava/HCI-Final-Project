/**
 * Small shared pieces for the SameHand screens. They reuse the class names and
 * assets from the team's existing design (src/index.css, public/assets) so the
 * new pages look like the Figma prototype.
 */
import type { ReactNode } from "react";
import type { Group, Person } from "./storeCore";

export function navigate(path: string, replace = false) {
  if (replace) window.location.replace(`#${path}`);
  else window.location.hash = path;
}

export function Arrow() {
  return (
    <span className="button-arrow" aria-hidden="true">
      ↗
    </span>
  );
}

export function ActionButton({
  children,
  tone = "blue",
  type = "button",
  disabled,
  onClick,
}: {
  children: ReactNode;
  tone?: "blue" | "orange";
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button className={`action-button action-button--${tone}`} type={type} onClick={onClick} disabled={disabled}>
      <span>{children}</span>
      <Arrow />
    </button>
  );
}

export function SiteHeader({ group, label }: { group?: Group; label?: string }) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <span className="site-brand">SameHand</span>
        {group ? (
          <span className="sh-header-group" style={{ background: group.color }}>
            {group.label}
          </span>
        ) : (
          label && <span className="sh-header-label">{label}</span>
        )}
      </div>
    </header>
  );
}

export function SiteFooter({ onLeave }: { onLeave?: () => void }) {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <p>SameHand · HCI Group Project</p>
        <p>Need a hand? Find a facilitator nearby.</p>
        {onLeave && (
          <button className="sh-leave-link" type="button" onClick={onLeave}>
            Leave quietly &amp; delete my data
          </button>
        )}
      </div>
    </footer>
  );
}

export function OfflineBanner() {
  return (
    <div className="sh-offline" role="alert">
      Lost connection to the event laptop. Stay on the event Wi-Fi — this page reconnects by itself.
    </div>
  );
}

export function splitTags(value?: string): string[] {
  return (value ?? "")
    .split(/[,&/]| and /)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function initialsOf(person: Pick<Person, "name" | "id">): string {
  const name = person.name?.trim();
  if (!name) return person.id.slice(-2);
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function Avatar({ person, large = false }: { person: Pick<Person, "name" | "id" | "photo">; large?: boolean }) {
  const className = large ? "profile-portrait sh-portrait" : "sh-avatar";
  return person.photo ? (
    <img className={className} src={person.photo} alt="" />
  ) : (
    <span className={className} aria-hidden="true">
      {initialsOf(person)}
    </span>
  );
}

export function FacilitatorCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="facilitator-card">
      <img className="facilitator-shape" src="/assets/34471.svg" alt="" />
      <img className="facilitator-icon" src="/assets/7d92d.svg" alt="" />
      <div>
        <h2>{title}</h2>
        <p>{children}</p>
      </div>
    </div>
  );
}

export function inches(value: number | undefined) {
  return typeof value === "number" ? `${value.toFixed(1)}"` : "—";
}
