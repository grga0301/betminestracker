// Clock times of single tips. Stored convention for every source: `date` = the match's UTC day, `kickoff` = Zagreb clock time.

/** UK clock time → Zagreb clock time (always one hour ahead, summer and winter). Text without a time is returned as it is. */
export function ukToZagreb(text: string): string {
  const m = text.match(/(\d{1,2}):(\d{2})/);
  return m ? `${String((Number(m[1]) + 1) % 24).padStart(2, '0')}:${m[2]}` : text;
}
