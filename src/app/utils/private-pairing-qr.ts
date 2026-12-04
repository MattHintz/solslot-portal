// Keep the WalletConnect pairing secret inside this page. The browser never asks an external QR service.
export async function privatePairingQr(uri:string):Promise<string>{
  if(!uri.startsWith('wc:') || uri.length>2048)throw new Error('The private pairing link is invalid.');
  // The optimized Angular build wraps this CommonJS package as a default export.
  const q=await import('qrcode');
  return (q.default??q).toDataURL(uri,{width:220,margin:4});
}
