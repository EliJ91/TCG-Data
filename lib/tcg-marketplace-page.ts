export const marketplacePagePath="/api/management/marketplace-page";
export const marketplaceAuthorizedSellerKey="b588dfe3";
export const marketplaceProductLines=["pokemon","pokemon-japan"] as const;
export const marketplacePageSize=50;
export const marketplaceMaxPages=100;
export type MarketplaceProductLine=typeof marketplaceProductLines[number];
