// Runs many API lookups a few at a time instead of all at once: a burst of ~100 requests through the Next.js
// dev proxy made it drop connections (ECONNRESET -> "Internal Server Error" instead of JSON) in parallel runs.

/** `fn` for every item, `size` at a time, results in the items' order (like Promise.all). */
export async function inBatches<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += size) results.push(...(await Promise.all(items.slice(i, i + size).map(fn))));
  return results;
}
