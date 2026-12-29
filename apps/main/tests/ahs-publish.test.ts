// @vitest-environment node
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

function publishFixture(failure = ""): unknown {
  const script = `
    import assert from 'node:assert/strict';
    import { runInNewContext } from 'node:vm';
    import { publish } from './scripts/ahs/publish.mjs';
    const failure = ${JSON.stringify(failure)};
    const committedAt = '2026-12-28T12:00:00Z';
    const target = { name:'Test bloom', referenceId:'ref' };
    const events = [];
    const row = {
      name:target.name, cultivarReferenceId:target.referenceId,
      traits:{ parentage:'Seedling' }, parentageTree:{tree:{}},
      canonicalUrl:'https://daylilycatalog.com/cultivar/test-bloom',
      imageUrl:'https://media.daylilycatalog.com/image.webp'
    };
    globalThis.fetch = async (href, opts) => {
      const url = new URL(href);
      const path = url.pathname;
      if (path === '/api/internal/search-candidate') {
        assert.equal(opts.headers.Authorization, 'Bearer secret');
        events.push('search');
        return Response.json({ quickCheck:'ok', cultivars:200, linkedListings:1 });
      }
      if (path.endsWith('/status')) return Response.json({
        ok:true,
        searchIndex:{status:'fresh',builtAt:committedAt,counts:{cultivars:200,linkedListings:1}},
        parentageIndex:{status:'fresh',builtAt:failure === 'stale' ? '2026-12-27' : committedAt,counts:{parentageNodes:1}}
      });
      if (path.endsWith('/match')) {
        const names = JSON.parse(opts.body).names;
        events.push(names.length);
        return Response.json({results:names.map(name => ({ exactMatch:{cultivarReferenceId:failure === 'match' ? 'wrong' : 'ref'} }))});
      }
      if (path.endsWith('/facets')) return Response.json({options:['Large']});
      if (url.searchParams.has('hasListings')) return Response.json({results:[{catalogListings:[{listingUrl:'/test/listing'}]}]});
      if (path.endsWith('/search')) return Response.json({results:failure === 'cdn' && url.protocol === 'https:' ? [] : [row]});
      if (path.startsWith('/cultivar/')) return new Response('<footer id="cultivar-metadata"></footer>');
      if (path.endsWith('.webp')) return new Response('image',{headers:{'content-type':'image/webp'}});
      throw new Error('Unexpected request ' + path);
    };
    async function run(code, input) {
      let output;
      await runInNewContext('(async()=>{'+code+'})()', {
        input, fetch, AbortSignal, URL, encodeURIComponent,
        console:{log:value => output = JSON.parse(value)},
        process:{cwd:()=>'/app/apps/main',env:{SEARCH_INDEX_CANDIDATE_TOKEN:'secret'}},
        require:key => ({
          'node:assert/strict': assert,
          'node:fs': {writeFileSync:()=>events.push('lock'),unlinkSync:()=>events.push('unlock')},
          'node:child_process':{execFileSync:()=>events.push('parentage')}
        })[key]
      });
      return output;
    }
    try {
      const result = await publish({expectedCount:200, targets:Array(181).fill(target), samples:[],committedAt},run);
      console.log(JSON.stringify({events,result}));
    } catch(error) {
      console.log(JSON.stringify({events,error:error.message}));
    }
  `;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
    }),
  ) as unknown;
}

it("builds search before parentage and matches every new cultivar in batches", () => {
  expect(publishFixture()).toMatchObject({
    events: ["search", "lock", "parentage", "unlock", 180, 1],
    result: { matched: 181, images: 2 },
  });
});

it.each([
  ["stale", "Parentage predates search"],
  ["match", "Wrong match"],
  ["cdn", "Check the CDN cache"],
])("identifies publication failure after commit (%s)", (failure, message) => {
  expect(JSON.stringify(publishFixture(failure))).toContain(message);
});
