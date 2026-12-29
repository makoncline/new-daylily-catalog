// @vitest-environment node
import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";

function report(setup: string, change = "", held: string[] = []): unknown {
  const script = `
    import { DatabaseSync } from "node:sqlite";
    import { review } from "./scripts/ahs/review.mjs";
    import { COMPARABLE_COLUMNS } from "./scripts/ahs/columns.mjs";
    const db = new DatabaseSync(":memory:");
    const columns = COMPARABLE_COLUMNS.filter(key => key !== "link_normalized_name");
    db.exec("ATTACH ':memory:' AS src");
    db.exec("CREATE TABLE src.cultivars(id TEXT PRIMARY KEY, last_updated, " + columns.join() + ")");
    db.exec("CREATE TABLE V2AhsCultivar(id TEXT PRIMARY KEY, last_updated, link_normalized_name, " + columns.join() + ")");
    db.exec("CREATE TABLE CultivarReference(id,normalizedName,v2AhsCultivarId)");
    db.exec("CREATE TABLE Listing(cultivarReferenceId)");
    db.exec("CREATE TABLE ImageAsset(cultivarReferenceId)");
    db.exec(${JSON.stringify(setup)});
    const previous = review({ db });
    previous.held = ${JSON.stringify(held)};
    db.exec(${JSON.stringify(change)});
    console.log(JSON.stringify(review({db, previous})));
  `;
  return JSON.parse(
    execFileSync(process.execPath, ["--input-type=module", "-e", script], {
      encoding: "utf8",
    }),
  ) as unknown;
}

it("separates prior holds from changed evidence and pairs award transfers", () => {
  const result = report(
    `
    INSERT INTO V2AhsCultivar(id, post_title, link_normalized_name, awards_json, images_count) VALUES
      ('1', 'A', 'a', '[{"name":"DCS","year":"2023"}]', 1),
      ('2', 'B', 'b', '[]', 2),
      ('3', 'C', 'c', '[]', 2),
      ('4', 'D', 'd', '[]', 1),
      ('5', 'E', 'e', '[]', 2);
    INSERT INTO CultivarReference SELECT id,link_normalized_name,id FROM V2AhsCultivar;
    INSERT INTO Listing VALUES ('3'), ('3');
    INSERT INTO ImageAsset VALUES ('3');
    INSERT INTO src.cultivars(id, post_title, awards_json, images_count, last_updated) VALUES
      ('1', 'A', '[]', 1, null),
      ('2', 'B', '[{"name":"DCS","year":2023}]', 2, null),
      ('3', 'C', '[]', 1, null),
      ('4', 'D', '[]', 1, 'later');
  `,
    "UPDATE src.cultivars SET images_count = 0 WHERE id = '3'",
    ["1", "3"],
  );
  expect(result).toMatchObject({
    summary: {
      changedRows: 3,
      ignoredLastUpdatedOnlyRows: 1,
      groups: { transfer: 2, loss: 1 },
    },
    rows: [
      { id: "1", prior: "held", group: "transfer" },
      { id: "2", prior: "same", group: "transfer" },
      {
        id: "3",
        prior: "changed",
        before: { images_count: 2 },
        after: { images_count: 0 },
        images: 1,
        listings: 2,
      },
    ],
    prodOnlyIds: ["5"],
    awardTransfers: [
      { name: "DCS", year: "2023", added: ["2"], removed: ["1"] },
    ],
  });
});

it("flags incoming duplicates, proposed renames and existing names before linking", () => {
  const result = report(`
    INSERT INTO V2AhsCultivar(id,post_title,link_normalized_name) VALUES ('1','Old','old');
    INSERT INTO CultivarReference VALUES ('r1','old','1'), ('r2','taken',NULL);
    INSERT INTO src.cultivars(id,post_title) VALUES
      ('1','Renamed'), ('2','RENAMED'), ('3','Twin'), ('4',' Twín '), ('5','Taken'), ('6','Fresh');
  `);
  expect(result).toMatchObject({
    summary: { groups: { identity: 5, new: 1 } },
    rows: [
      { group: "identity", otherIncomingIds: ["2"] },
      { group: "identity", otherIncomingIds: ["1"] },
      { group: "identity", otherIncomingIds: ["4"] },
      { group: "identity", otherIncomingIds: ["3"] },
      { group: "identity", referenceId: "r2" },
      {
        group: "new",
        after: { post_title: "Fresh", link_normalized_name: "fresh" },
      },
    ],
  });
});

it("reopens the Pink Sparkles exception when an empty registration gains data", () => {
  const setup = `
    INSERT INTO src.cultivars(id, post_title, post_id, images_count) VALUES ('104523', 'Pink Sparkles', '184256', 0);
    INSERT INTO src.cultivars(id, post_title, primary_hybridizer_name, seedling_number)
      VALUES ('105351','Pink Sparkles','William R Waldrop','20-73');
  `;
  expect(report(setup)).toMatchObject({
    exceptions: [{ id: "104523", status: "hold" }],
  });
  expect(
    report(setup, "UPDATE src.cultivars SET color='pink' WHERE id='104523'", [
      "104523",
    ]),
  ).toMatchObject({
    exceptions: [{ id: "104523", status: "revisit" }],
    rows: [{ group: "identity", prior: "changed" }, { group: "identity" }],
  });
});

it("ranks repeated label changes and separates possible credit loss and mixed rows", () => {
  const result = report(`
    INSERT INTO V2AhsCultivar(id, post_title, link_normalized_name, hybridizer_code_legacy, bloom_season_names, bloom_season_ids, ploidy_names)
      VALUES ('1','One','one',null,'Mid-Late','139',null),
        ('2','Two','two','Smith & Jones','Mid-Late','139',null),
        ('3','Three','three',null,'Mid-Late','139','Diploid');
    INSERT INTO CultivarReference SELECT id,link_normalized_name,id FROM V2AhsCultivar;
    INSERT INTO src.cultivars(id, post_title, hybridizer_code_legacy, bloom_season_names, bloom_season_ids)
      SELECT id,post_title,hybridizer_code_legacy,'Midseason-Late',bloom_season_ids FROM V2AhsCultivar;
    UPDATE src.cultivars SET primary_hybridizer_name='John Smith' WHERE id='2';
  `);
  expect(result).toMatchObject({
    summary: {
      patterns: [
        {
          field: "bloom_season_names",
          before: "Mid-Late",
          after: "Midseason-Late",
          count: 3,
        },
      ],
    },
    rows: [
      { group: "label" },
      { group: "credit", displayCredit: ["Smith & Jones", "John Smith"] },
      {
        group: "loss",
        before: { ploidy_names: "Diploid" },
        after: { ploidy_names: null },
      },
    ],
  });
});
