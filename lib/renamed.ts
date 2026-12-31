/** Airports whose code changed: old, then new. Sources switch at different times, so either has to work. */
export const RENAMED = [["PBI", "DJT"]] as const;

/** The other code for an airport that has two. */
export const otherCode = (code: string): string | undefined => {
  const pair = RENAMED.find((p) => (p as readonly string[]).includes(code));
  return pair?.find((c) => c !== code);
};
