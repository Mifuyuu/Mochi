import { expect, test, vi } from "vitest";

// @ts-expect-error Plain JavaScript, as Cloudflare runs it.
import worker from "./index.js";

const ask = (headers: Record<string, string>, env = { KEY: "k" }): Promise<Response> =>
  worker.fetch(new Request("https://worker.example/", { headers }), env);

test("pictures are fetched only with the key, and without anything of the request", async () => {
  const web = vi.fn(async (..._: unknown[]) => new Response("picture", { headers: { "Set-Cookie": "a=b" } }));
  vi.stubGlobal("fetch", web);
  const picture = { "X-Picture": "https://x.org/a.png" };
  expect((await ask(picture)).status).toBe(401);
  expect((await ask({ ...picture, Authorization: "Bearer x" })).status).toBe(401);
  expect((await ask({ ...picture, Authorization: "Bearer " }, { KEY: "" })).status).toBe(401);
  expect((await ask({ Authorization: "Bearer k", "X-Picture": "file:///x" })).status).toBe(400);
  expect((await ask({ Authorization: "Bearer k" })).status).toBe(400);
  expect(web).not.toHaveBeenCalled();

  const answer = await ask({ ...picture, Authorization: "Bearer k", Cookie: "c=d" });
  expect(await answer.text()).toBe("picture");
  expect(answer.headers.get("Set-Cookie")).toBeNull();
  expect(web.mock.calls).toEqual([["https://x.org/a.png", { headers: { "User-Agent": "Mozilla/5.0" } }]]);
});
