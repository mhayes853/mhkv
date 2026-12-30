/** The size of the pieces that a file is saved in, so that a small write does not save all of it. */
export const BLOCK_SIZE = 16_384;

/** What is different about a file from how it is saved. */
export class FileChanges {
  /** The blocks to save, some of which can be past the end of the file by now. */
  readonly blocks = new Set<number>();
  /** The first block whose saved contents are of no use, as are those of all after it. */
  obsoleteFrom = Infinity;

  addWrite(at: number, length: number): void {
    const end = at + length;
    for (let block = Math.floor(at / BLOCK_SIZE); block * BLOCK_SIZE < end; block++) {
      this.blocks.add(block);
    }
  }

  addShrink(size: number): void {
    this.obsoleteFrom = Math.min(this.obsoleteFrom, Math.ceil(size / BLOCK_SIZE));
    // The end of the last block is zeros now.
    if (size % BLOCK_SIZE !== 0) this.blocks.add(Math.floor(size / BLOCK_SIZE));
  }

  /** Adds what changed since, for changes that were not saved after all. */
  merge(others: FileChanges): void {
    for (const block of others.blocks) this.blocks.add(block);
    this.obsoleteFrom = Math.min(this.obsoleteFrom, others.obsoleteFrom);
  }
}
