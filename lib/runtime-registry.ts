/** Shared global registry pattern for Next standalone duplicate module bundles. */

export function readRegistryCell<T extends object>(key: symbol): T | null {
  const bag = globalThis as Record<symbol, T | undefined>;
  if (!Object.prototype.hasOwnProperty.call(bag, key)) return null;
  const cell = bag[key];
  return cell && typeof cell === "object" ? cell : null;
}

export function adoptRegistryCell<T extends object>(
  key: symbol,
  localCell: T,
  isWellFormed: (cell: T) => boolean,
  plantedError: string,
): T {
  const existing = readRegistryCell<T>(key);
  if (existing) {
    if (existing !== localCell) {
      if (!isWellFormed(existing)) throw new Error(plantedError);
      return existing;
    }
    return localCell;
  }
  const bag = globalThis as Record<symbol, T>;
  Object.defineProperty(bag, key, {
    value: localCell,
    writable: false,
    configurable: false,
    enumerable: false,
  });
  return localCell;
}

export function sealRegistryCell<T extends object>(cell: T): T {
  return Object.freeze(cell);
}