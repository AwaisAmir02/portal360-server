const fs = require("fs");
const path = require("path");

const versionFile = path.join(__dirname, "../version.json");
const current = JSON.parse(fs.readFileSync(versionFile, "utf8"));
const [major, minor, patch] = current.version.split(".").map(Number);
const bumpType = process.argv[2] || "patch";

let newVersion;
if (bumpType === "major") newVersion = `${major + 1}.0.0`;
else if (bumpType === "minor") newVersion = `${major}.${minor + 1}.0`;
else newVersion = `${major}.${minor}.${patch + 1}`;

const updated = {
  version: newVersion,
  buildNumber: current.buildNumber + 1,
  lastDeploy: new Date().toISOString(),
};

fs.writeFileSync(versionFile, JSON.stringify(updated, null, 2));
console.log(`Version bumped: ${current.version} → ${newVersion}`);