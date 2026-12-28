import { expect, test } from "./fixtures";

test.use({ javaScriptEnabled: false });

test("public pages and discovery tools give the same terms for data and images", async ({
  page,
  request,
  baseURL,
}) => {
  await page.goto("/terms");
  const policy = page.getByText(/live or saved site data/i);
  await expect(policy).toBeVisible();
  await expect(policy).toContainText("crawling public pages");
  await expect(policy).toContainText("scrape or reverse engineer");
  await expect(policy).toContainText("competing products, even with credit");
  await expect(policy).toContainText(
    "Every page that reuses our data must visibly link to Daylily Catalog",
  );
  await expect(policy).toContainText("our tools and link previews");
  await expect(policy).toContainText("permission to reuse others’ images");
  const text = await policy.innerText();
  const terms = `${baseURL}/terms`;

  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toContain("User-Agent: *\nAllow: /");
  expect(robots).toContain("# Don’t scrape or reverse engineer");
  expect(robots).toContain(terms);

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
    expect(guide, path).toContain("decline it and share only the public link");
    expect(guide, path).toContain(terms);
    expect(guide, path).toContain(`[Daylily Catalog](${baseURL}/)`);
    expect(guide, path).not.toMatch(/AI training|ai-train=yes|ai-input=yes/i);
  }

  const catalog = await request.get("/.well-known/api-catalog");
  expect((await catalog.json()).linkset[0]["terms-of-service"]).toContainEqual({
    href: terms,
    type: "text/html",
  });
  const { info } = await (await request.get("/openapi.json")).json();
  expect(info.termsOfService).toBe(terms);
  expect(info.description).toContain(text);

  const server = await request.get("/.well-known/mcp/server-card.json");
  expect((await server.json()).serverInfo.description).toContain(text);
  const init = await request.post("/api/mcp/server", {
    data: { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
  });
  const { instructions } = (await init.json()).result;
  expect(instructions).toContain(text);
  expect(instructions).toContain("decline it and share only the public link");
  expect(instructions).toContain(terms);
  expect(instructions).toContain("canonicalUrl, listingUrl or catalogUrl");
});

test("agents can follow a public listing from MCP to its source and terms", async ({
  page,
  request,
  baseURL,
}) => {
  const id = "integration-existing-listing";
  const listing = await request.get(`/api/v1/public/listings/${id}`);
  expect((await listing.json()).id).toBe(id);
  expect(listing.headers()["access-control-expose-headers"]).toContain("Link");
  const tool = await request.post("/api/mcp/server", {
    data: {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "daylily.get_public_listing", arguments: { id } },
    },
  });
  for (const response of [listing, tool]) {
    expect(response.headers().link).toContain(
      '</terms>; rel="terms-of-service"',
    );
    expect(response.headers().link).toContain('</llms.txt>; rel="service-doc"');
  }

  const { canonicalUrl } = (await tool.json()).result.structuredContent.listing;
  expect(canonicalUrl).toBe(`${baseURL}/integration-seller/existing-bloom`);
  await page.goto(canonicalUrl);
  await expect(
    page.getByRole("heading", { name: "Existing Bloom", exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('head link[rel="terms-of-service"]'),
  ).toHaveAttribute("href", "/terms");
  await expect(page.locator('head link[rel="describedby"]')).toHaveAttribute(
    "href",
    "/llms.txt",
  );
});
