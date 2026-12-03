import { useEffect, useState } from "react";
import ScanStation from "./ScanStation";
import { useStore } from "./store";
import { OfflineBanner, SiteFooter, SiteHeader } from "./ui";

/* =====================================================================
 * SameHand routes (hash-based, so it works on any static host)
 *
 * Organizer screens
 *   #/scan        laptop next to the hand scanner (Task 1)
 * ===================================================================== */

export type Route = { screen: "landing" } | { screen: "scan" };

function parseHash(): Route {
  const parts = window.location.hash.replace(/^#/, "").split("/").filter(Boolean);
  switch (parts[0]) {
    case "scan":
      return { screen: "scan" };
    default:
      return { screen: "landing" };
  }
}

function useRoute(): Route {
  const [route, setRoute] = useState<Route>(parseHash);
  useEffect(() => {
    const onChange = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

const titles: Record<Route["screen"], string> = {
  landing: "Welcome",
  scan: "Scan station",
};

function LandingScreen() {
  return (
    <main className="home-page">
      <div className="home-intro">
        <p className="project-label">SameHand</p>
        <div className="home-heading">
          <p className="home-eyebrow">WELCOME!</p>
          <h1>Meet people who share your hand size.</h1>
          <p>
            Start at the scan table: read what the scanner records, place your hand, then scan the QR
            code it shows you. Just want to watch a round first? That’s welcome too.
          </p>
        </div>
      </div>
    </main>
  );
}

export default function App() {
  const route = useRoute();
  const { offline } = useStore();

  useEffect(() => {
    document.title = `${titles[route.screen]} · SameHand`;
  }, [route.screen]);

  const page = route.screen === "scan" ? <ScanStation /> : <LandingScreen />;

  return (
    <div className="site">
      <SiteHeader label={route.screen === "scan" ? "Scan station" : undefined} />
      {offline && <OfflineBanner />}
      <div className="site-content">{page}</div>
      <SiteFooter />
    </div>
  );
}
