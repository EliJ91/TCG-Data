import { appHome } from "../lib/client-api";

export default function WorkspaceNav({current}: {current: "inventory"|"demand"}) {
  const home=appHome();
  return <nav className="workspace-nav" aria-label="Workspace">
    <a href={home} aria-current={current==="inventory" ? "page" : undefined}>Inventory</a>
    <a href={home+"?page=tournament-demand"} aria-current={current==="demand" ? "page" : undefined}>Tournament Demand</a>
  </nav>;
}
