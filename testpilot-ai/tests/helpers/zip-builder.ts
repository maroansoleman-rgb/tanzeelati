import { deflateRawSync, crc32 } from "node:zlib";

export interface ZipEntry { name: string; data?: Buffer | string; mode?: number; deflate?: boolean; dir?: boolean; encrypted?: boolean }

/** Minimal ZIP writer that allows hostile names/modes, which normal libraries refuse to create. */
export function buildZip(entries: ZipEntry[]): Buffer {
  const locals: Buffer[] = []; const centrals: Buffer[] = []; let offset = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, "utf8");
    const raw = Buffer.from(e.data ?? "");
    const plain = e.deflate ? deflateRawSync(raw) : raw;
    const body = e.encrypted ? Buffer.concat([Buffer.alloc(12), plain]) : plain; // traditional encryption adds a 12-byte header
    const crc = crc32(raw) >>> 0;
    const flags = e.encrypted ? 1 : 0;
    const method = e.deflate ? 8 : 0;
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(flags, 6); lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(name.length, 26);
    const local = Buffer.concat([lh, name, body]);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE((3 << 8) | 20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(flags, 8); ch.writeUInt16LE(method, 10);
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(name.length, 28);
    const mode = e.mode ?? (e.dir ? 0o040755 : 0o100644);
    ch.writeUInt32LE(((mode << 16) >>> 0), 38); ch.writeUInt32LE(offset, 42);
    centrals.push(Buffer.concat([ch, name])); locals.push(local); offset += local.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
