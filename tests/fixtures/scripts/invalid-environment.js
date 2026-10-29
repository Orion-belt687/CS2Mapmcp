import { readFileSync } from "node:fs";
readFileSync("never-executed.txt");
document.title = "Not a browser";
process.exit(99);
