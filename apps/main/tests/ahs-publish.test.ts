// @vitest-environment node
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

function publishFixture(failure = ""): unknown {
  const script = `
    import assert from 'node:assert/strict';
    import { runInNewContext } from 'node:vm';
    import { publish } from './scripts/ahs/publish.mjs';
    const failure = ${JSON.stringify(failure)};
    const target = { name:'Dan', referenceId:'ref' };
    const updatedAt = '2026-12-28 12:00:00';
    const imageUrl = 'https://media.daylilycatalog.com/image.webp';
    const sample = {...target, cultivarId:'123', updatedAt, traits:{parentage:'Seedling'}, assetId:null, imageUrl};
    const events = [];
    const row = {
      name:target.name, cultivarReferenceId:target.referenceId,
      source:{updatedAt:failure === 'old' ? 'earlier' : updatedAt},
      traits:{ parentage:failure === 'trait' ? 'Wrong' : 'Seedling' }, parentageTree:{tree:{}},
      v2AhsCultivarId:failure === 'id' ? '456' : '123',
      imageAsset:failure === 'image' ? {id:'superseded'} : null,
      canonicalUrl:'https://daylilycatalog.com/cultivar/test-bloom',
      imageUrl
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
        searchIndex:{refreshing:failure === 'busy',status:'fresh',builtAt:new Date().toISOString(),counts:{cultivars:200,linkedListings:1}},
        parentageIndex:{status:'fresh',builtAt:failure === 'stale' ? '2026-12-27' : new Date().toISOString(),counts:{parentageNodes:1}}
      });
      if (path.endsWith('/match')) {
        const names = JSON.parse(opts.body).names;
        events.push(names.length);
        return Response.json({results:names.map(name => ({ exactMatch:{cultivarReferenceId:failure === 'match' ? 'wrong' : 'ref'} }))});
      }
      if (path.endsWith('/facets')) return Response.json({options:['Large']});
      if (url.searchParams.has('hasListings')) return Response.json({results:[{catalogListings:[{listingUrl:'/test/listing'}]}]});
      if (path.endsWith('/search')) {
        assert.equal(url.searchParams.get('q'),'Dan');
        assert.equal(url.searchParams.get('cultivarName'),'Dan');
        return Response.json({results:failure === 'cdn' && url.protocol === 'https:' ? [] : [row]});
      }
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
          'node:fs': {
            writeFileSync:()=>{
              if(failure==='lock')throw Object.assign(new Error(),{code:'EEXIST'});
              events.push('lock');
            },
            statSync:()=>({mtimeMs:Date.now()-3600000}),
            unlinkSync:()=>events.push('unlock')
          },
          'node:child_process':{execFileSync:()=>events.push('parentage')}
        })[key]
      });
      return output;
    }
    try {
      const result = await publish({expectedCount:200, targets:[...Array(180).fill(target),sample], samples:[sample]},run);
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
    events: ["search", "lock", "parentage", "unlock", 180, 2],
    result: { matched: 182, images: 2 },
  });
});

it("waits for a scheduled search build and triggers another sync", () => {
  expect(publishFixture("busy")).toMatchObject({
    events: ["search", "search", "lock", "parentage", "unlock", 180, 2],
  });
});

it.each([
  ["old", "Stale source"],
  ["trait", "Wrong parentage"],
  ["id", "Wrong registration"],
  ["image", "Wrong image asset"],
  ["lock", "Parentage lock is 60 minutes old"],
  ["stale", "Parentage predates search"],
  ["match", "Wrong match"],
  ["cdn", "Check the CDN cache"],
])("identifies publication failure after commit (%s)", (failure, message) => {
  expect(JSON.stringify(publishFixture(failure))).toContain(message);
});

it("checks approved traits and the restored registration and image on recovery", () => {
  const script = `
    import { DatabaseSync } from "node:sqlite";
    import { prepare } from "./scripts/ahs/plan.mjs";
    const db = new DatabaseSync(":memory:");
    db.exec("ATTACH ':memory:' AS src");
    db.exec("CREATE TABLE src.cultivars(id TEXT, post_title, color, image_url)");
    db.exec("CREATE TABLE V2AhsCultivar(id TEXT, post_title, color, link_normalized_name, updatedAt)");
    db.exec("CREATE TABLE CultivarReference(id, normalizedName, v2AhsCultivarId, updatedAt)");
    db.exec("CREATE TABLE Listing(cultivarReferenceId)");
    db.exec('CREATE TABLE ImageAsset(id, cultivarReferenceId, kind, status, displayUrl, "order", createdAt)');
    db.exec("INSERT INTO V2AhsCultivar VALUES ('1','Bea','blue','bea',101), ('2','Dan','red','dan',100), ('3','Hidden',null,null,101)");
    db.exec("INSERT INTO CultivarReference VALUES ('a','bea','1',100),('b','dan','2',101),('c',null,'3',100)");
    db.exec("INSERT INTO ImageAsset VALUES ('prior','b','cultivar','ready','old.webp',0,100)");
    db.exec("INSERT INTO src.cultivars VALUES ('1',' Bea ','gold',null),('4','Dan','white','new.webp')");
    const plan = prepare(db, {rows:[{id:'1',isNew:false},{id:'4',isNew:true}],awardTransfers:[]},
      {report:"r",reason:"correction",include:['1','4'],relinks:{'4':{referenceId:"b",from:"2",supersede:["prior"]}}});
    console.log(JSON.stringify(plan));
  `;
  const result: unknown = JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
    }),
  );
  expect(result).toMatchObject({
    forward: {
      expectedCount: 2,
      targets: [{ cultivarId: "4", assetId: null, imageUrl: "new.webp" }],
      samples: [{ name: "Bea", traits: { color: "gold" } }],
    },
    reverse: {
      expectedCount: 2,
      targets: [{ cultivarId: "2", assetId: "prior", imageUrl: "old.webp" }],
      samples: [{ updatedAt: "101", traits: { color: "blue" } }],
    },
  });
});
