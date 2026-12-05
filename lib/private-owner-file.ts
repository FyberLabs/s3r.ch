import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";

export function readPrivateOwnerFile(path: string, limit = 65_536): Buffer {
  if (!process.getuid || !constants.O_NOFOLLOW || !constants.O_NONBLOCK) {
    throw new Error("Private owner file required");
  }
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.uid !== process.getuid() || (stat.mode & 0o077) || stat.size > limit) {
      throw new Error("Private owner file required");
    }

    // The checked file can still grow. Bound the bytes read from its descriptor.
    const data = Buffer.alloc(limit + 1);
    let size = 0;
    while (size < data.length) {
      const count = readSync(fd, data, size, data.length - size, null);
      if (!count) break;
      size += count;
    }
    if (size > limit) throw new Error("Private file too large");
    return data.subarray(0, size);
  } finally {
    closeSync(fd);
  }
}
