export type ChunkRange = [startIndex: number, endIndex: number];

/**
 * Compact bitset for tracking persisted or acknowledged chunk indices without storing
 * per-chunk objects in memory.
 */
export class ChunkBitset {
  public readonly totalChunks: number;
  private readonly bytes: Uint8Array;

  constructor(totalChunks: number, initialBytes?: Uint8Array) {
    if (!Number.isInteger(totalChunks) || totalChunks < 0) {
      throw new RangeError(`Invalid totalChunks: ${totalChunks}`);
    }
    this.totalChunks = totalChunks;
    const expectedByteLen = Math.ceil(totalChunks / 8);
    if (initialBytes) {
      if (initialBytes.length !== expectedByteLen) {
        throw new RangeError(
          `Expected bitset byte length ${expectedByteLen}, got ${initialBytes.length}`
        );
      }
      this.bytes = new Uint8Array(initialBytes);
    } else {
      this.bytes = new Uint8Array(expectedByteLen);
    }
  }

  public has(index: number): boolean {
    this.assertIndex(index);
    const byteIndex = index >>> 3;
    const bitMask = 1 << (index & 7);
    return ((this.bytes[byteIndex] ?? 0) & bitMask) !== 0;
  }

  public set(index: number): boolean {
    this.assertIndex(index);
    const byteIndex = index >>> 3;
    const bitMask = 1 << (index & 7);
    const prev = this.bytes[byteIndex] ?? 0;
    if ((prev & bitMask) !== 0) {
      return false;
    }
    this.bytes[byteIndex] = prev | bitMask;
    return true;
  }

  public clear(index: number): void {
    this.assertIndex(index);
    const byteIndex = index >>> 3;
    const bitMask = 1 << (index & 7);
    this.bytes[byteIndex] = (this.bytes[byteIndex] ?? 0) & ~bitMask;
  }

  public count(): number {
    let total = 0;
    for (let i = 0; i < this.totalChunks; i++) {
      if (this.has(i)) total++;
    }
    return total;
  }

  public isComplete(): boolean {
    return this.count() === this.totalChunks;
  }

  public toBytes(): Uint8Array {
    return new Uint8Array(this.bytes);
  }

  public toReceivedRanges(): ChunkRange[] {
    const ranges: ChunkRange[] = [];
    let runStart = -1;
    for (let i = 0; i < this.totalChunks; i++) {
      if (this.has(i)) {
        if (runStart === -1) runStart = i;
      } else if (runStart !== -1) {
        ranges.push([runStart, i - 1]);
        runStart = -1;
      }
    }
    if (runStart !== -1) {
      ranges.push([runStart, this.totalChunks - 1]);
    }
    return ranges;
  }

  public toMissingRanges(): ChunkRange[] {
    const ranges: ChunkRange[] = [];
    let runStart = -1;
    for (let i = 0; i < this.totalChunks; i++) {
      if (!this.has(i)) {
        if (runStart === -1) runStart = i;
      } else if (runStart !== -1) {
        ranges.push([runStart, i - 1]);
        runStart = -1;
      }
    }
    if (runStart !== -1) {
      ranges.push([runStart, this.totalChunks - 1]);
    }
    return ranges;
  }

  public static fromRanges(totalChunks: number, ranges: ChunkRange[]): ChunkBitset {
    const bitset = new ChunkBitset(totalChunks);
    for (const [start, end] of ranges) {
      if (start < 0 || end >= totalChunks || start > end) {
        throw new RangeError(`Invalid chunk range [${start}, ${end}] for total=${totalChunks}`);
      }
      for (let i = start; i <= end; i++) {
        bitset.set(i);
      }
    }
    return bitset;
  }

  private assertIndex(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.totalChunks) {
      throw new RangeError(`Chunk index ${index} out of bounds [0, ${this.totalChunks})`);
    }
  }
}

export function expandMissingIndices(ranges: ChunkRange[]): number[] {
  const result: number[] = [];
  for (const [start, end] of ranges) {
    for (let i = start; i <= end; i++) {
      result.push(i);
    }
  }
  return result;
}
