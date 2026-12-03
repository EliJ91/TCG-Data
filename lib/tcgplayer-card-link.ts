export function tcgPlayerCardUrl(productId: unknown, name?: string) {
  const id=String(productId??"");
  if (/^\d+$/.test(id)) return "https://www.tcgplayer.com/product/"+id+"?Language=all&page=1";
  return name?.trim()?"https://www.tcgplayer.com/search/all/product?q="+encodeURIComponent(name.trim()):undefined;
}

export function tcgPlayerListingUrl(productId: string) {
  return /^\d+$/.test(productId) ? "https://store.tcgplayer.com/admin/product/manage/"+productId : undefined;
}
