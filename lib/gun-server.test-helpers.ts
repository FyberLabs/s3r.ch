/** Release Gun test doubles so the Node test runner can exit. */
export function resetServerGunForTests(): void {
  const g = globalThis as { __s3rchGun?: unknown; __s3rchGunHydrated?: boolean };
  delete g.__s3rchGun;
  delete g.__s3rchGunHydrated;
}