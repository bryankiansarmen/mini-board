// The API caps how many rows a response holds and cuts off the rest without an
// error, which for a list in ascending order drops the newest. This asks again
// from where the last response ended until the count is reached. Only the first
// request needs to return a count.
export async function readAllRows<T>(
  page: (from: number) => PromiseLike<{
    data: T[] | null;
    count: number | null;
    error: { message: string } | null;
  }>,
): Promise<T[]> {
  const rows: T[] = [];
  let total = 0;
  do {
    const { data, count, error } = await page(rows.length);
    if (error) throw new Error(error.message);
    if (rows.length === 0) total = count ?? 0;
    // Rows deleted since the count was taken leave fewer than expected.
    if (!data || data.length === 0) break;
    rows.push(...data);
  } while (rows.length < total);
  return rows;
}
