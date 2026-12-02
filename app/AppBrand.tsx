import { Layers3 } from "lucide-react";
import { appHome } from "../lib/client-api";

export function AppWordmark() {
  return <span className="wordmark">TCG <span>Edge</span></span>;
}

export function AppBrand() {
  return (
    <a className="brand" href={appHome()}>
      <span className="brand-icon" aria-hidden="true"><Layers3 size={22} /></span>
      <AppWordmark />
    </a>
  );
}
