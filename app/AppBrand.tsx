import { Layers3 } from "lucide-react";
import { appHome } from "../lib/client-api";
import { version } from "../package.json";

const buildNumber = process.env.NEXT_PUBLIC_TCG_BUILD_NUMBER;

export function AppWordmark() {
  return <span className="wordmark">TCG <span>Edge</span></span>;
}

export function AppBrand() {
  return (
    <a className="brand" href={appHome()} aria-label="TCG Edge" aria-describedby="app-build-version">
      <span className="brand-icon" aria-hidden="true"><Layers3 size={22} /></span>
      <span className="brand-text">
        <AppWordmark />
        <span className="brand-version" id="app-build-version">
          v{version}{buildNumber && ` · build ${buildNumber}`}
        </span>
      </span>
    </a>
  );
}
