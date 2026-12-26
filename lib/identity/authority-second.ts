// The issuer and Plane compare evaluatedAt with their current UTC second
// both before and after verification. Leave time for the network and verifier.
export function authorityDelay(milliseconds: number) {
  const elapsed = milliseconds % 1000;
  return elapsed <= 100 ? 0 : 1000 - elapsed;
}

export async function authoritySecond() {
  const delay = authorityDelay(Date.now());
  if (delay) await new Promise(resolve => setTimeout(resolve, delay));
  return Math.floor(Date.now() / 1000);
}
