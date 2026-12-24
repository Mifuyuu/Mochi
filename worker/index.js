/** Fetches pictures for Mochi, so that senders see the internet address of Cloudflare, not the user's. */
export default {
  async fetch(request, env) {
    // Without the key, anyone could use up what the account may do for free.
    const given = request.headers.get("Authorization") ?? "";
    if (!env.KEY || (await digest(given)) !== (await digest(`Bearer ${env.KEY}`))) {
      return new Response(null, { status: 401 });
    }
    const address = request.headers.get("X-Picture") ?? "";
    if (!/^https?:\/\//i.test(address) || !URL.canParse(address)) {
      return new Response(null, { status: 400 });
    }
    // Nothing of the request goes along, and of the answer only the picture comes back.
    const answer = await fetch(address, { headers: { "User-Agent": "Mozilla/5.0" } });
    return new Response(answer.body, { status: answer.status });
  },
};

/** Compared instead of the keys, as the time that takes says nothing about them. */
async function digest(text) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))).join();
}
