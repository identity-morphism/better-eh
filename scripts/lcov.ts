/** The lcov reader behind the coverage floor check. */

export interface LcovRecord {
  path: string;
  found: number;
  hit: number;
}

/** Parse every record in an lcov report; records without a path are skipped. */
export function parseLcovRecords(text: string): LcovRecord[] {
  const records: LcovRecord[] = [];
  for (const block of text.split("end_of_record")) {
    let path: string | undefined;
    let found = 0;
    let hit = 0;
    for (const line of block.split("\n")) {
      if (line.startsWith("SF:")) {
        path = line.slice(3).trim();
      } else if (line.startsWith("LF:")) {
        found = Number(line.slice(3));
      } else if (line.startsWith("LH:")) {
        hit = Number(line.slice(3));
      }
    }
    if (path !== undefined) {
      records.push({ path, found, hit });
    }
  }
  return records;
}
