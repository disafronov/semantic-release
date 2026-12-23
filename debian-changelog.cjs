const fs = require("node:fs");
const path = require("node:path");

function field(control, name) {
  const source = control.split(/\r?\n\s*\r?\n/)[0];
  const match = source.match(new RegExp("^" + name + ":[ \\t]*(.+)$", "im"));
  if (!match || !match[1].trim()) throw new Error("Missing Debian control field: " + name);
  return match[1].trim();
}

function render(control, version, notes, date = new Date()) {
  const source = field(control, "Source");
  const maintainer = field(control, "Maintainer");
  if (!/^[a-z0-9][a-z0-9+.-]+$/.test(source)) throw new Error("Invalid Debian Source");
  if (!/^.+ <[^<>\s]+@[^<>\s]+>$/.test(maintainer)) throw new Error("Invalid Debian Maintainer");
  if (!/^\d+\.\d+\.\d+(?:-rc\.\d+)?$/.test(version)) throw new Error("Unsupported Debian release version: " + version);
  const debVersion = version.replace("-", "~");
  const lines = (notes || "").replace(/\r\n/g, "\n").split("\n");
  const body = lines.filter(line => line.trim()).map(line => {
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    const bullet = line.match(/^\s*[-*]\s+(.*)$/);
    const clean = value => value.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1").replace(/\*\*/g, "");
    if (heading) return "  * " + clean(heading[1]);
    if (bullet) return "  * " + clean(bullet[1]);
    return "    " + clean(line.trim());
  });
  if (!body.length) body.push("  * Release " + version);
  if (!body[0].startsWith("  * ")) body.unshift("  * Release " + version);
  return source + " (" + debVersion + ") unstable; urgency=medium\n\n" +
    body.join("\n") + "\n\n -- " + maintainer + "  " +
    date.toUTCString().replace("GMT", "+0000") + "\n";
}

function prepare(_config, { cwd, nextRelease }) {
  const control = fs.readFileSync(path.join(cwd, "debian/control"), "utf8");
  const target = path.join(cwd, "debian/changelog");
  const previous = fs.existsSync(target) ? fs.readFileSync(target, "utf8") : "";
  fs.writeFileSync(target, render(control, nextRelease.version, nextRelease.notes) + (previous ? "\n" + previous : ""));
}

module.exports = { prepare, render };
