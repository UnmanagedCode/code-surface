// Adds one event to a feed that agent-timeline and agent-cards show.
import fs from 'node:fs';

const given = process.argv.slice(2);
if (given.length !== 4 || given.some((a) => !a.trim())) {
  console.error("Usage: node post.mjs <feed file> <agent id> <type> '<text>'");
  process.exit(2);
}
const [file, agent, type, text] = given;
// One write, so that agents can post at the same time. The newline in front ends a line that another writer left open; an empty line does no harm.
fs.appendFileSync(file, `\n${JSON.stringify({ at: new Date().toISOString(), agent, type, text })}\n`);
