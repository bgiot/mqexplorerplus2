/** What a macOS app of ours needs beyond that of Electron. */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

/** What macOS shows when it asks whether the app may reach the local network (CON-072). */
export const localNetworkText = 'MQ Explorer Plus 2 connects to the queue managers you choose. Without this it cannot reach those on your local network.';

const MH_MAGIC_64 = 0xfeedfacf;
const LC_UUID = 0x1b;

/**
 * Gives the main program an ID of its own. All apps with the same Electron have the same one, and macOS then takes one
 * for another when it decides about the local network (Apple's technical notes TN3178 and TN3179). Sign afterwards.
 * The ID only depends on `seed`, so the same version always gets the same one.
 */
export function setProgramId(executable, seed) {
  const file = readFileSync(executable);
  if (file.readUInt32LE(0) !== MH_MAGIC_64) throw new Error(`${executable} is not a program for one kind of processor`);
  const commands = file.readUInt32LE(16);
  for (let i = 0, at = 32; i < commands; i++, at += file.readUInt32LE(at + 4)) {
    if (file.readUInt32LE(at) !== LC_UUID) continue;
    const id = createHash('sha256').update(seed).digest().subarray(0, 16);
    id[6] = (id[6] & 0x0f) | 0x80; // version 8: made in our own way
    id[8] = (id[8] & 0x3f) | 0x80;
    id.copy(file, at + 8);
    writeFileSync(executable, file);
    return;
  }
  throw new Error(`${executable} has no ID`);
}
