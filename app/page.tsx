import Inventory from "./Inventory";
import TournamentDemand from "./TournamentDemand";
import TCGManagement from "./TCGManagement";
import { getChatGPTUser, chatGPTSignInPath } from "./chatgpt-auth";
export const dynamic = "force-dynamic";

export default async function Home({searchParams}: {searchParams: Promise<{page?: string|string[]}>}) {
  const user = await getChatGPTUser();
  const page=(await searchParams).page;
  if (user && page==="tournament-demand") return <TournamentDemand legacyScope={"chatgpt|"+user.userId}/>;
  if (user && page==="tcg-management") return <TCGManagement legacyScope={"chatgpt|"+user.userId}
    marketplaceRefreshAllowed={process.env.NEXT_PUBLIC_TCGPLAYER_MARKETPLACE_PERMITTED==="true"}/>;
  if (user) return <Inventory />;
  return (
    <main className="signin">
      <div className="signin-card">
        <div className="wordmark">
          SortSwift <span>Market</span>
        </div>
        <h1>Your inventory. A clearer next move.</h1>
        <p>
          Import your SortSwift CSV, research sales, and find the cards worth
          listing. Your inventory and API credentials stay private.
        </p>
        <a
          className="button primary"
          href={chatGPTSignInPath(page==="tournament-demand" || page==="tcg-management"?"/?page="+page:"/")}
          target="_top"
        >
          Sign in with ChatGPT
        </a>
      </div>
    </main>
  );
}
