// Token times are in whole seconds, so this outlasts the usual difference.
const CLOCK_DELAY_MS = 1000;

async function isIssuedInFuture(response: Response) {
  if (response.status !== 401) return false;
  try {
    // A copy, so that the caller can still read the body.
    const body = await response.clone().json();
    return (
      body?.code === "PGRST303" &&
      String(body.message).includes("issued at future")
    );
  } catch {
    return false;
  }
}

// The fetch of every Supabase client that acts for a user. Some versions of the
// data API reject a token made moments ago because their clock is slightly
// behind, which would greet a new user with an error page. The token is checked
// before the query runs, so sending even a write again is safe.
export const fetchRetryingFreshToken: typeof fetch = async (input, init) => {
  // Sending a body uses it up, unless it is plain data in `init`.
  const again = input instanceof Request ? input.clone() : input;
  const response = await fetch(input, init);
  if (init?.body instanceof ReadableStream) return response;
  if (!(await isIssuedInFuture(response))) return response;

  await new Promise((resolve) => setTimeout(resolve, CLOCK_DELAY_MS));
  // Within one render Next.js answers a repeated GET from memory, which would be
  // the same rejection. Passing a signal opts out of that.
  return fetch(again, {
    ...init,
    signal: init?.signal ?? new AbortController().signal,
  });
};
