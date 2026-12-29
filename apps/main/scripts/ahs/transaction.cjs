const assert = require("node:assert/strict");

/**
 * @param {import("@libsql/client").Client} client
 * @param {Array<{sql:string,links?:object[],expected?:number,affected?:number}>} commands
 */
async function transact(client, commands) {
  const tx = await client.transaction("write");
  try {
    for (let i = 0; i < commands.length; ) {
      const start = i;
      let bytes = 0;
      while (i < commands.length) {
        const current = commands[i];
        assert(current);
        const size = Buffer.byteLength(JSON.stringify(current.sql));
        assert(size <= 850000, "SQL statement exceeds the batch limit");
        if (bytes + size > 850000) break;
        bytes += size;
        i++;
      }
      const chunk = commands.slice(start, i);
      const results = await tx.batch(chunk.map((x) => x.sql));
      assert.equal(results.length, chunk.length);
      for (const [j, result] of results.entries()) {
        const command = chunk[j];
        assert(command);
        const matches = command.links
          ? JSON.stringify(result.rows) === JSON.stringify(command.links)
          : command.affected !== undefined
            ? result.rowsAffected === command.affected
            : result.rows[0]?.[0] === command.expected;
        assert(
          matches,
          "Baseline or result mismatch at statement " + (start + j + 1),
        );
      }
    }
    await tx.commit();
  } catch (error) {
    if (!tx.closed) await tx.rollback();
    throw error;
  }
}
module.exports = { transact };
