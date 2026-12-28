import { expect, test } from "./fixtures";

test("public pages and discovery tools give the same terms for data and images", async ({
  page,
  request,
  baseURL,
}) => {
  await page.goto("/terms");
  const policy = page.getByText(/live or saved site data/i);
  await expect(policy).toBeVisible();
  await expect(policy).toContainText("crawling public pages");
  await expect(policy).toContainText("competing products");
  await expect(policy).toContainText("our tools and link previews");
  await expect(policy).toContainText("permission to reuse others’ images");
  const text = await policy.innerText();
  const terms = `${baseURL}/terms`;

  for (const path of [
    "/",
    "/llms.txt",
    "/llms-full.txt",
    "/.well-known/agent-skills/daylily-catalog/SKILL.md",
  ]) {
    const response = await request.get(path, {
      headers: { accept: "text/markdown" },
    });
    expect(response.status(), path).toBe(200);
    const guide = await response.text();
    expect(guide, path).toContain(text);
    expect(guide, path).toContain(terms);
    expect(guide, path).not.toMatch(/AI training|ai-train=yes|ai-input=yes/i);
  }

  const api = await request.get("/openapi.json");
  expect((await api.json()).info.termsOfService).toBe(terms);
});
